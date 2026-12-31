import type { Kysely } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import { bothKeys, type Fetched } from "./ownCopy.ts";

const gettingIt = () => new ApiError("conflict", "this video is already being downloaded");

/**
 * Starts a person's download again with `start`; 409 when another of theirs is getting the same
 * video, with their cookies or without. The two are fetches of their own (`ownRevision`), so
 * `downloads_one_active` refuses only the one like it: both would run, and leave the video in their
 * library twice.
 */
export async function startAlone<T>(
  db: Kysely<Database>,
  row: Fetched & { id: string; user_id: string },
  start: () => Promise<T>,
): Promise<T> {
  const other = await db
    .selectFrom("downloads")
    .select("id")
    .where("user_id", "=", row.user_id)
    .where("id", "!=", row.id)
    .where("fetch_key", "in", bothKeys(row, row.user_id))
    .where("state", "in", ["queued", "running"])
    .executeTakeFirst();
  if (other !== undefined) throw gettingIt();
  try {
    return await start();
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw gettingIt();
    throw err;
  }
}
