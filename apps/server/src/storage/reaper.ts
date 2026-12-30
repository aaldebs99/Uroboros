import { sql, type Kysely, type Transaction } from "kysely";
import type { Logger } from "pino";
import type { Database } from "../db/schema.ts";
import { fetchKey } from "../downloads/fetchKey.ts";
import { failureText, noteTaskEvent } from "../health/taskEvents.ts";
import { scrubPrefix } from "../previews/scrub.ts";
import { reapRun } from "./reapEvent.ts";
import type { MediaStore } from "./store.ts";

/**
 * The reaper (docs/automation.md): files no library entry has referenced for a day are deleted,
 * with media rows nothing uses. Mark and sweep: a rendition is marked when its last entry goes and
 * swept once marked past the grace; the 24 hours are an undo window (queueing the video again links
 * the stored file at once).
 */

export const REAPER_GRACE_MS = 86_400_000;
export const REAPER_EVERY_MS = 900_000;
const TRASH_BATCH = 500;
const ACTIVE = ["queued", "running"] as const;

const olderThan = (ms: number) => sql<Date>`now() - make_interval(secs => ${ms / 1000})`;

/**
 * Marks renditions no entry plays or keeps as a version (docs/library.md "Versions"), and unmarks
 * those that gained one again.
 */
export async function markOrphans(
  db: Kysely<Database>,
): Promise<{ marked: number; unmarked: number }> {
  const marked = await sql`
    UPDATE renditions r SET orphaned_at = now()
    WHERE r.orphaned_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM library_entries e WHERE e.rendition_id = r.id)
      AND NOT EXISTS (SELECT 1 FROM entry_versions v WHERE v.rendition_id = r.id)`.execute(db);
  const unmarked = await sql`
    UPDATE renditions r SET orphaned_at = NULL
    WHERE r.orphaned_at IS NOT NULL
      AND (EXISTS (SELECT 1 FROM library_entries e WHERE e.rendition_id = r.id)
        OR EXISTS (SELECT 1 FROM entry_versions v WHERE v.rendition_id = r.id))`.execute(db);
  return {
    marked: Number(marked.numAffectedRows ?? 0n),
    unmarked: Number(unmarked.numAffectedRows ?? 0n),
  };
}

const trash = (tx: Transaction<Database>, keys: string[]) =>
  keys.length === 0
    ? Promise.resolve()
    : tx
        .insertInto("storage_trash")
        .values(keys.map((key) => ({ key })))
        .onConflict((oc) => oc.column("key").doNothing())
        .execute()
        .then(() => undefined);

/**
 * Deletes one marked rendition if, under its row lock, nothing needs it: no entry (checked in a new
 * statement, so one committed while we waited for the lock counts) and no active download of its
 * fetch key. Its key goes to the trash in the same transaction.
 */
async function sweepOne(db: Kysely<Database>, id: string): Promise<number | null> {
  return db.transaction().execute(async (tx) => {
    const r = await tx
      .selectFrom("renditions")
      .select(["id", "media_id", "storage_key", "profile_id", "profile_revision", "size_bytes"])
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
    if (r === undefined) return null;
    const used = await tx
      .selectFrom("library_entries")
      .select("id")
      .where("rendition_id", "=", id)
      .executeTakeFirst();
    if (used !== undefined) return null;
    const kept = await tx
      .selectFrom("entry_versions")
      .select("entry_id")
      .where("rendition_id", "=", id)
      .executeTakeFirst();
    if (kept !== undefined) return null;
    // A rendition whose profile is gone (its owner's account deleted) has no fetch to wait for.
    if (r.profile_id !== null) {
      const m = await tx
        .selectFrom("media")
        .select(["extractor", "video_id"])
        .where("id", "=", r.media_id)
        .executeTakeFirstOrThrow();
      const key = fetchKey(m.extractor, m.video_id, r.profile_id, r.profile_revision);
      const active = await tx
        .selectFrom("downloads")
        .select("id")
        .where("fetch_key", "=", key)
        .where("state", "in", ACTIVE)
        .executeTakeFirst();
      if (active !== undefined) return null;
    }
    // Any playback sessions go with it (cascade), and their folders to the trash (a trigger).
    await tx.deleteFrom("renditions").where("id", "=", id).execute();
    await trash(tx, [r.storage_key]);
    return Number(r.size_bytes);
  });
}

/** Sweeps renditions marked more than `graceMs` ago; returns how many went, and what they took. */
export async function sweepRenditions(
  db: Kysely<Database>,
  graceMs: number,
): Promise<{ swept: number; bytes: number }> {
  const due = await db
    .selectFrom("renditions")
    .select("id")
    .where("orphaned_at", "<", olderThan(graceMs))
    .execute();
  let swept = 0;
  let bytes = 0;
  for (const { id } of due) {
    const size = await sweepOne(db, id);
    if (size === null) continue;
    swept++;
    bytes += size;
  }
  return { swept, bytes };
}

/** Deletes one media row with no renditions and no active download, trashing its sidecar keys. */
async function sweepMediaOne(db: Kysely<Database>, id: string): Promise<boolean> {
  return db.transaction().execute(async (tx) => {
    const m = await tx
      .selectFrom("media")
      .select(["id", "extractor", "video_id", "thumbnail_key", "info_key", "preview_key"])
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
    if (m === undefined) return false;
    const rendition = await tx
      .selectFrom("renditions")
      .select("id")
      .where("media_id", "=", id)
      .executeTakeFirst();
    const active = await tx
      .selectFrom("downloads")
      .select("id")
      .where("extractor", "=", m.extractor)
      .where("video_id", "=", m.video_id)
      .where("state", "in", ACTIVE)
      .executeTakeFirst();
    if (rendition !== undefined || active !== undefined) return false;
    const subs = await tx
      .selectFrom("subtitles")
      .select("storage_key")
      .where("media_id", "=", id)
      .execute();
    await tx.deleteFrom("media").where("id", "=", id).execute();
    await tx.deleteFrom("scrub_previews").where("media_id", "=", id).execute();
    const keys = [m.thumbnail_key, m.info_key, m.preview_key, ...subs.map((s) => s.storage_key)];
    // The scrub previews' folder whether or not a row says they were made: a run that stored
    // its grids and lost the media before recording them leaves them there too.
    await trash(tx, [...keys.filter((k): k is string => k !== null), scrubPrefix(id)]);
    return true;
  });
}

/**
 * Trashes the scrub previews (docs/library.md "Scrub previews") of rows whose media is gone: the
 * release before deletes media without knowing them, and a run can record them just as its media
 * goes. Returns how many went.
 */
export async function sweepScrubOrphans(db: Kysely<Database>): Promise<number> {
  const orphans = await db
    .selectFrom("scrub_previews as s")
    .select("s.media_id")
    .where((eb) =>
      eb.not(
        eb.exists(eb.selectFrom("media as m").select("m.id").whereRef("m.id", "=", "s.media_id")),
      ),
    )
    .limit(TRASH_BATCH)
    .execute();
  for (const { media_id } of orphans) {
    await db.transaction().execute(async (tx) => {
      await tx.deleteFrom("scrub_previews").where("media_id", "=", media_id).execute();
      await trash(tx, [scrubPrefix(media_id)]);
    });
  }
  return orphans.length;
}

/** Sweeps media with no renditions left, untouched for `graceMs`; returns how many went. */
export async function sweepMedia(db: Kysely<Database>, graceMs: number): Promise<number> {
  const due = await db
    .selectFrom("media as m")
    .select("m.id")
    .where("m.updated_at", "<", olderThan(graceMs))
    .where((eb) =>
      eb.not(
        eb.exists(
          eb.selectFrom("renditions as r").select("r.id").whereRef("r.media_id", "=", "m.id"),
        ),
      ),
    )
    .execute();
  let swept = 0;
  for (const { id } of due) if (await sweepMediaOne(db, id)) swept++;
  return swept;
}

/** Whether any row still points at `key` (a video's keys repeat when it comes back). */
async function inUse(db: Kysely<Database>, key: string): Promise<boolean> {
  const { rows } = await sql<{ used: boolean }>`
    SELECT EXISTS (SELECT 1 FROM renditions WHERE storage_key = ${key})
        OR EXISTS (SELECT 1 FROM media WHERE thumbnail_key = ${key} OR info_key = ${key})
        OR EXISTS (SELECT 1 FROM subtitles WHERE storage_key = ${key}) AS used`.execute(db);
  return rows[0]?.used ?? false;
}

/**
 * Deletes trashed files, then their trash rows; a failed delete stays for the next pass, and a key
 * some row uses again is only dropped from the trash. Returns how many files went and how many
 * could not be deleted.
 */
export async function emptyTrash(
  db: Kysely<Database>,
  store: MediaStore,
  logger: Logger,
): Promise<{ deleted: number; failed: number }> {
  const keys = await db
    .selectFrom("storage_trash")
    .select("key")
    .orderBy("added_at")
    .limit(TRASH_BATCH)
    .execute();
  let deleted = 0;
  let failed = 0;
  for (const { key } of keys) {
    try {
      if (key.endsWith("/")) {
        // A prefix (a playback session's folder): nothing else is stored under it.
        await store.deletePrefix(key);
        deleted++;
      } else if (!(await inUse(db, key))) {
        await store.delete(key);
        deleted++;
      }
      await db.deleteFrom("storage_trash").where("key", "=", key).execute();
    } catch (err) {
      failed++;
      logger.warn({ err, key }, "deleting a reaped file failed; retrying on the next pass");
    }
  }
  return { deleted, failed };
}

/**
 * One reaper pass: mark, sweep renditions, media and orphaned scrub previews, empty the trash. Each
 * pass is logged in Admin › Health's Events.
 */
export async function reapOnce(
  db: Kysely<Database>,
  store: MediaStore,
  logger: Logger,
  graceMs = REAPER_GRACE_MS,
) {
  const startedAt = Date.now();
  try {
    const marks = await markOrphans(db);
    const { swept: renditions, bytes } = await sweepRenditions(db, graceMs);
    const media = await sweepMedia(db, graceMs);
    const scrubs = await sweepScrubOrphans(db);
    const { deleted: files, failed } = await emptyTrash(db, store, logger);
    if (renditions + media + scrubs + files > 0) {
      logger.info({ ...marks, renditions, media, scrubs, files }, "the reaper freed storage");
    }
    const run = reapRun({ marked: marks.marked, renditions, bytes, media, files, failed });
    await noteTaskEvent({ db, logger }, { task: "storage_cleanup", ...run, startedAt });
    return { ...marks, renditions, media, scrubs, files };
  } catch (err) {
    await noteTaskEvent(
      { db, logger },
      {
        task: "storage_cleanup",
        outcome: "failed",
        summary: "Cleaning up storage failed",
        detail: failureText(err),
        startedAt,
      },
    );
    throw err;
  }
}
