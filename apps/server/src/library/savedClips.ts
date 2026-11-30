import { type ClipRange, roundClip, type SavedClip } from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { ApiError } from "../api/errors.ts";
import { checkClip } from "../exports/clip.ts";
import { base, ENTRY_COLUMNS, toEntry, type EntryRow } from "./query.ts";

/**
 * Saved clips (docs/sharing.md#clips): a range of a video in the person's own library, kept to open
 * again from Library › Clips. A bookmark, not a file. Saved by Save clip, or by sharing the clip
 * (only it, or the whole video opened at it); `name` is the clip's own, apart from the video's
 * details. The table's foreign key removes a video's clips with it.
 */

type Db = Kysely<Database>;

type ClipRow = EntryRow & {
  clip_id: string;
  clip_start: number;
  clip_end: number;
  clip_name: string | null;
  saved_at: Date;
};

const toClip = (r: ClipRow): SavedClip => ({
  id: r.clip_id,
  start: r.clip_start,
  end: r.clip_end,
  name: r.clip_name,
  savedAt: r.saved_at.toISOString(),
  entry: toEntry(r),
});

/** `userId`'s clips with their videos, newest first; with `clipId`, that one alone. */
async function clipRows(db: Db, userId: string, clipId?: string): Promise<ClipRow[]> {
  let q = base(db, userId)
    .innerJoin("saved_clips as sc", (j) =>
      j.onRef("sc.entry_id", "=", "e.id").on("sc.user_id", "=", userId),
    )
    .select([
      ...ENTRY_COLUMNS,
      "sc.id as clip_id",
      "sc.clip_start",
      "sc.clip_end",
      "sc.name as clip_name",
      "sc.created_at as saved_at",
    ] as never)
    .orderBy("sc.created_at", "desc")
    .orderBy("sc.id", "desc");
  if (clipId !== undefined) q = q.where("sc.id", "=", clipId);
  return (await q.execute()) as unknown as ClipRow[];
}

/** The person's clips, newest first. */
export async function listClips(db: Db, userId: string): Promise<SavedClip[]> {
  return (await clipRows(db, userId)).map(toClip);
}

async function oneClip(db: Db, userId: string, clipId: string): Promise<SavedClip> {
  const row = (await clipRows(db, userId, clipId))[0];
  if (row === undefined) throw new ApiError("not_found", "no such clip");
  return toClip(row);
}

/**
 * Keeps `range` of `entryId`, the person's own, unless it is kept already: the same range once,
 * however often it is saved or shared. Answers the clip and whether it is new.
 */
async function keep(db: Db, userId: string, entryId: string, range: ClipRange) {
  const r = roundClip(range);
  const made = await db
    .insertInto("saved_clips")
    .values({ user_id: userId, entry_id: entryId, clip_start: r.start, clip_end: r.end })
    .onConflict((oc) => oc.columns(["user_id", "entry_id", "clip_start", "clip_end"]).doNothing())
    .returning("id")
    .executeTakeFirst();
  const id =
    made?.id ??
    (
      await db
        .selectFrom("saved_clips")
        .select("id")
        .where("user_id", "=", userId)
        .where("entry_id", "=", entryId)
        .where("clip_start", "=", r.start)
        .where("clip_end", "=", r.end)
        .executeTakeFirstOrThrow()
    ).id;
  return { clip: await oneClip(db, userId, id), created: made !== undefined };
}

/**
 * The length of the person's own entry's file, as a copy reads it (the file's probe, else the
 * site's); 404 when the entry is not theirs.
 */
async function durationOf(db: Db, userId: string, entryId: string): Promise<number | null> {
  const row = await db
    .selectFrom("library_entries as e")
    .innerJoin("media as m", "m.id", "e.media_id")
    .innerJoin("renditions as r", "r.id", "e.rendition_id")
    .select((eb) => eb.fn.coalesce("r.duration", "m.duration").as("duration"))
    .where("e.id", "=", entryId)
    .where("e.user_id", "=", userId)
    .executeTakeFirst();
  if (row === undefined) throw new ApiError("not_found", "no such library entry");
  return row.duration;
}

/**
 * Save clip: keeps `range` of the person's own video, checked as a copy's is (`checkClip`: one a
 * hair past the end ends there; further out, too short, or of a file whose length isn't known is
 * refused).
 */
export async function saveClip(
  db: Db,
  userId: string,
  entryId: string,
  range: ClipRange,
): Promise<{ clip: SavedClip; created: boolean }> {
  const checked = checkClip(range, await durationOf(db, userId, entryId));
  return keep(db, userId, entryId, checked);
}

/**
 * A clip shared (on its own, or the whole video opened at it) is saved too. The share is made
 * already, so a range that doesn't fit the video saves nothing rather than failing it.
 */
export async function keepSharedClip(
  db: Db,
  userId: string,
  entryId: string,
  range: ClipRange,
): Promise<void> {
  let checked: ClipRange;
  try {
    checked = checkClip(range, await durationOf(db, userId, entryId));
  } catch (err) {
    if (err instanceof ApiError) return;
    throw err;
  }
  await keep(db, userId, entryId, checked);
}

/** Names a clip, apart from its video's title; null or empty goes back to none. */
export async function renameClip(
  db: Db,
  userId: string,
  clipId: string,
  name: string | null,
): Promise<SavedClip> {
  const done = await db
    .updateTable("saved_clips")
    .set({ name: name === null || name === "" ? null : name, updated_at: new Date() })
    .where("id", "=", clipId)
    .where("user_id", "=", userId)
    .executeTakeFirst();
  if (done.numUpdatedRows === 0n) throw new ApiError("not_found", "no such clip");
  return oneClip(db, userId, clipId);
}

export async function removeClip(db: Db, userId: string, clipId: string): Promise<void> {
  const done = await db
    .deleteFrom("saved_clips")
    .where("id", "=", clipId)
    .where("user_id", "=", userId)
    .executeTakeFirst();
  if (done.numDeletedRows === 0n) throw new ApiError("not_found", "no such clip");
}

/** The person's own name for their saved clip of exactly `range` of the entry, if they gave one. */
export async function clipNameFor(
  db: Db,
  userId: string,
  entryId: string,
  range: ClipRange,
): Promise<string | null> {
  const row = await db
    .selectFrom("saved_clips")
    .select("name")
    .where("user_id", "=", userId)
    .where("entry_id", "=", entryId)
    .where("clip_start", "=", range.start)
    .where("clip_end", "=", range.end)
    .executeTakeFirst();
  return row?.name ?? null;
}
