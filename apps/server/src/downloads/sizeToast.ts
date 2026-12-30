import { sql, type Kysely } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import { publishDownloadEvent, publishDownloadEvents } from "./events.ts";

/** The toast that asks a person about a download of theirs held for its size (docs/push.md#asking). */

/**
 * Takes it down on every device of theirs; the download still waits, on the Downloads page. Theirs
 * alone: 404 for anyone else's. One already answered (on another device, a moment before) is no
 * conflict: its toast is gone either way.
 */
export async function dismissSizeToast(
  db: Kysely<Database>,
  userId: string,
  id: string,
): Promise<void> {
  const row = await db
    .updateTable("downloads")
    // No earlier than the hold it is about, whose time is a replica's clock, not the database's.
    .set({ size_toast_dismissed_at: sql<Date>`greatest(now(), size_held_at)` })
    .where("id", "=", id)
    .where("user_id", "=", userId)
    .returning("id")
    .executeTakeFirst();
  if (row === undefined) throw new ApiError("not_found", "no such download");
  await publishDownloadEvent(db, { kind: "state", downloadId: id, userId });
}

/** Tells the person's open pages of their held downloads anew, once they turned these toasts on or off. */
export async function republishHeld(db: Kysely<Database>, userId: string): Promise<void> {
  const held = await db
    .selectFrom("downloads")
    .select("id")
    .where("user_id", "=", userId)
    .where("state", "=", "queued")
    .where("size_held_at", "is not", null)
    .execute();
  if (held.length === 0) return;
  await publishDownloadEvents(
    db,
    held.map((d) => ({ kind: "state", downloadId: d.id, userId })),
  );
}
