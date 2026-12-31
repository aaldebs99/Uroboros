import { sql, type Kysely, type Transaction } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import { lockKey } from "../shared/lockKeys.ts";
import { bothKeys, type Fetched } from "./ownCopy.ts";

/** Has `tx` alone dispatch the person's downloads, or start one of them over, until it ends. */
export async function holdDownloads(tx: Transaction<Database>, userId: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(${lockKey("DOWN", userId)})`.execute(tx);
}

const gettingIt = () => new ApiError("conflict", "this video is already being downloaded");

/**
 * Starts a person's download over with `start`, in its transaction; 409 while another of theirs is
 * getting the same video, with their cookies or without. Those two are fetches of their own
 * (`ownRevision`), so `downloads_one_active` refuses only the one like it: both would run, and leave
 * the video in their library twice. The link pasted again as this commits still can (`queueDownload`
 * looks without waiting for it, as a long playlist would hold up every dispatch); an index over both
 * is for the release after this one (migrations/20261231011722_drop_one_active_video.sql).
 */
export async function startAlone<T>(
  db: Kysely<Database>,
  row: Fetched & { id: string; user_id: string },
  start: (tx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  try {
    return await db.transaction().execute(async (tx) => {
      await holdDownloads(tx, row.user_id);
      const other = await tx
        .selectFrom("downloads")
        .select("id")
        .where("user_id", "=", row.user_id)
        .where("id", "!=", row.id)
        .where("fetch_key", "in", bothKeys(row, row.user_id))
        .where("state", "in", ["queued", "running"])
        .executeTakeFirst();
      if (other !== undefined) throw gettingIt();
      return start(tx);
    });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw gettingIt();
    throw err;
  }
}
