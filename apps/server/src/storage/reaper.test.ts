import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { seededDefault } from "../../test/downloads.ts";
import { eventually } from "../../test/eventually.ts";
import { TestDb } from "../../test/testDb.ts";
import { queueDownload } from "../downloads/dispatch.ts";
import { scrubSheetKey } from "../previews/scrub.ts";
import { fetchKey } from "../downloads/fetchKey.ts";
import type { ProfileRow } from "../downloads/profiles.ts";
import { freeKey } from "../worker/fetch.ts";
import { createStore, type MediaStore } from "./index.ts";
import { renditionKey } from "./keys.ts";
import { emptyTrash, markOrphans, reapOnce, sweepMedia, sweepRenditions } from "./reaper.ts";

const logger = pino({ level: "silent" });
const DAY = 86_400_000;
let t: TestDb;
let store: MediaStore;
let profile: ProfileRow;
let src: string;

beforeAll(async () => {
  t = await TestDb.create();
  const root = await mkdtemp(join(tmpdir(), "uroboros-reaper-"));
  store = createStore({ kind: "filesystem", root });
  profile = await seededDefault(t.db);
  src = join(await mkdtemp(join(tmpdir(), "uroboros-reaper-src-")), "f");
  await writeFile(src, "bytes");
});
afterAll(async () => {
  await t.close();
});

/** A media row with one stored rendition, its file in the store. */
async function stored(opts: { orphanedHoursAgo?: number; updatedHoursAgo?: number } = {}) {
  const videoId = randomUUID();
  const ago = (h: number | undefined) =>
    h === undefined ? undefined : new Date(Date.now() - h * 3_600_000);
  const m = await t.db
    .insertInto("media")
    .values({
      extractor: "youtube",
      video_id: videoId,
      ...(opts.updatedHoursAgo === undefined ? {} : { updated_at: ago(opts.updatedHoursAgo) }),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const key = `media/${m.id}/video.mp4`;
  await store.put(key, src, "video/mp4");
  const r = await t.db
    .insertInto("renditions")
    .values({
      media_id: m.id,
      profile_id: profile.id,
      profile_revision: profile.revision,
      storage_key: key,
      size_bytes: 5,
      orphaned_at: ago(opts.orphanedHoursAgo) ?? null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return { mediaId: m.id, renditionId: r.id, key, videoId };
}

const exists = async (table: "renditions" | "media", id: string) =>
  (await t.db.selectFrom(table).select("id").where("id", "=", id).executeTakeFirst()) !== undefined;

/** A media's scrub previews row, `sheets` grids of them. */
const scrubbed = (mediaId: string, sheets: number) =>
  t.db
    .insertInto("scrub_previews")
    .values({
      media_id: mediaId,
      every_seconds: 10,
      frames: sheets * 25,
      width: 320,
      height: 180,
      sheets,
      bytes: sheets,
    })
    .execute();

const scrubRow = (mediaId: string) =>
  t.db
    .selectFrom("scrub_previews")
    .select("media_id")
    .where("media_id", "=", mediaId)
    .executeTakeFirst();

async function entryOn(renditionId: string, mediaId: string) {
  const u = await signedIn(t.db, { username: `reap-${randomUUID().slice(0, 8)}` });
  await t.db
    .insertInto("library_entries")
    .values({ user_id: u.userId, media_id: mediaId, rendition_id: renditionId })
    .execute();
  return u;
}

describe("the reaper", () => {
  it("marks an unreferenced rendition and unmarks one that gained an entry", async () => {
    const a = await stored();
    await markOrphans(t.db);
    const marked = async () =>
      (
        await t.db
          .selectFrom("renditions")
          .select("orphaned_at")
          .where("id", "=", a.renditionId)
          .executeTakeFirstOrThrow()
      ).orphaned_at;
    expect(await marked()).not.toBeNull();
    await entryOn(a.renditionId, a.mediaId);
    await markOrphans(t.db);
    expect(await marked()).toBeNull();
  });

  it("deletes a rendition orphaned past the grace and trashes, then deletes, its file", async () => {
    const a = await stored({ orphanedHoursAgo: 25 });
    const young = await stored({ orphanedHoursAgo: 1 });
    await reapOnce(t.db, store, logger);
    expect(await exists("renditions", a.renditionId)).toBe(false);
    expect(await store.stat(a.key)).toBeNull();
    expect(await exists("renditions", young.renditionId)).toBe(true);
    expect(await store.stat(young.key)).not.toBeNull();
    expect(
      await t.db.selectFrom("storage_trash").selectAll().where("key", "=", a.key).execute(),
    ).toEqual([]);
  });

  it("logs each pass in Admin › Health's Events, what it freed or that nothing was due", async () => {
    // What earlier tests left is cleaned up first, so the next pass finds nothing.
    await reapOnce(t.db, store, logger);
    await t.db.deleteFrom("task_events").execute();
    await reapOnce(t.db, store, logger);
    const a = await stored({ orphanedHoursAgo: 25 });
    await reapOnce(t.db, store, logger);
    const logged = await t.db
      .selectFrom("task_events")
      .select(["task", "outcome", "summary"])
      .orderBy("at")
      .execute();
    expect(logged[0]).toEqual({
      task: "storage_cleanup",
      outcome: "nothing",
      summary: "Nothing to clean up",
    });
    expect(logged[1]).toMatchObject({ task: "storage_cleanup", outcome: "did_something" });
    expect(logged[1]?.summary).toMatch(/^Deleted 1 file no one has \(/);
    expect(await exists("renditions", a.renditionId)).toBe(false);
  });

  it("logs a pass whose deletes the store refused as failed", async () => {
    await reapOnce(t.db, store, logger);
    await t.db.deleteFrom("task_events").execute();
    const key = `trash/${randomUUID()}`;
    await store.put(key, src, "application/octet-stream");
    await t.db.insertInto("storage_trash").values({ key }).execute();
    const refusing: MediaStore = {
      ...store,
      delete() {
        return Promise.reject(new Error("storage is down"));
      },
    };
    await reapOnce(t.db, refusing, logger);
    expect(
      await t.db.selectFrom("task_events").select(["task", "outcome", "summary"]).execute(),
    ).toEqual([
      {
        task: "storage_cleanup",
        outcome: "failed",
        summary: "1 file could not be deleted; retrying on the next pass",
      },
    ]);
    await reapOnce(t.db, store, logger);
    expect(await store.stat(key)).toBeNull();
  });

  it("reaper skips a rendition that gained an entry", async () => {
    const a = await stored({ orphanedHoursAgo: 48 });
    await entryOn(a.renditionId, a.mediaId);
    expect((await sweepRenditions(t.db, DAY)).swept).toBe(0);
    expect(await exists("renditions", a.renditionId)).toBe(true);
  });

  it("keeps a rendition an active download is fetching", async () => {
    const a = await stored({ orphanedHoursAgo: 48 });
    const u = await signedIn(t.db, { username: `reap-active-${randomUUID().slice(0, 8)}` });
    await t.db
      .insertInto("downloads")
      .values({
        user_id: u.userId,
        profile_id: profile.id,
        profile_revision: profile.revision,
        args: JSON.stringify({}),
        extractor: "youtube",
        video_id: a.videoId,
        url: "https://www.youtube.com/watch?v=x",
        fetch_key: fetchKey("youtube", a.videoId, profile.id, profile.revision),
        state: "running",
      })
      .execute();
    expect((await sweepRenditions(t.db, DAY)).swept).toBe(0);
    expect(await exists("renditions", a.renditionId)).toBe(true);
  });

  it("queueDownload waits for the reaper and fetches anew", async () => {
    const a = await stored({ orphanedHoursAgo: 48 });
    const u = await signedIn(t.db, { username: `reap-race-${randomUUID().slice(0, 8)}` });
    const reaper = await t.db.startTransaction().execute();
    await reaper
      .selectFrom("renditions")
      .select("id")
      .where("id", "=", a.renditionId)
      .forUpdate()
      .execute();
    try {
      const queued = t.db.transaction().execute((tx) =>
        queueDownload(tx, {
          userId: u.userId,
          requestId: null,
          extractor: "youtube",
          videoId: a.videoId,
          url: "https://www.youtube.com/watch?v=x",
          title: null,
          profile,
        }),
      );
      queued.catch(() => undefined);
      // queueDownload is now waiting on the reaper's row lock (not merely not there yet).
      await eventually(async () => {
        const r = await sql<{ n: string }>`
          SELECT count(*)::text AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
          WHERE NOT l.granted AND a.datname = current_database()`.execute(t.db);
        expect(r.rows[0]?.n).toBe("1");
      });
      await reaper.deleteFrom("renditions").where("id", "=", a.renditionId).execute();
      await reaper.commit().execute();
      expect((await queued).outcome).toBe("queued");
    } finally {
      // A failed wait must not leave the transaction holding a pooled connection.
      if (!reaper.isCommitted) await reaper.rollback().execute();
    }
  });

  it("deletes media with no renditions, its sidecar keys, subtitles and scrub previews", async () => {
    const m = await t.db
      .insertInto("media")
      .values({
        extractor: "youtube",
        video_id: randomUUID(),
        updated_at: new Date(Date.now() - 2 * DAY),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const keys = [
      `media/${m.id}/thumb.jpg`,
      `media/${m.id}/info.json`,
      `media/${m.id}/subs/en.vtt`,
      `.previews/${m.id}.mp4`,
      scrubSheetKey(m.id, 0),
      scrubSheetKey(m.id, 1),
    ];
    for (const k of keys) await store.put(k, src, "application/octet-stream");
    await scrubbed(m.id, 2);
    await t.db
      .updateTable("media")
      .set({ thumbnail_key: keys[0], info_key: keys[1], preview_key: keys[3] })
      .where("id", "=", m.id)
      .execute();
    await t.db
      .insertInto("subtitles")
      .values({ media_id: m.id, lang: "en", storage_key: keys[2] ?? "" })
      .execute();
    expect(await sweepMedia(t.db, DAY)).toBeGreaterThanOrEqual(1);
    expect(await exists("media", m.id)).toBe(false);
    expect(await scrubRow(m.id)).toBeUndefined();
    await emptyTrash(t.db, store, logger);
    for (const k of keys) expect(await store.stat(k)).toBeNull();
  });

  it("trashes the scrub previews of a row whose media is gone (deleted by the release before)", async () => {
    const gone = randomUUID();
    const grids = [scrubSheetKey(gone, 0), scrubSheetKey(gone, 1)];
    for (const k of grids) await store.put(k, src, "image/jpeg");
    await scrubbed(gone, 2);
    await reapOnce(t.db, store, logger);
    expect(await scrubRow(gone)).toBeUndefined();
    for (const k of grids) expect(await store.stat(k)).toBeNull();
  });

  it("empties the trash and retries a failed delete", async () => {
    const key = `trash/${randomUUID()}`;
    await store.put(key, src, "application/octet-stream");
    await t.db.insertInto("storage_trash").values({ key }).execute();
    let failOnce = true;
    const flaky: MediaStore = {
      ...store,
      async delete(k) {
        // Only this key's: the pass also empties what other tests left in the trash.
        if (failOnce && k === key) {
          failOnce = false;
          throw new Error("storage is down");
        }
        await store.delete(k);
      },
    };
    await emptyTrash(t.db, flaky, logger);
    expect(
      await t.db.selectFrom("storage_trash").select("key").where("key", "=", key).execute(),
    ).toHaveLength(1);
    await emptyTrash(t.db, flaky, logger);
    expect(
      await t.db.selectFrom("storage_trash").select("key").where("key", "=", key).execute(),
    ).toEqual([]);
    expect(await store.stat(key)).toBeNull();
  });

  it("empties a trashed prefix", async () => {
    const dir = `.transcodes/${randomUUID()}/`;
    await store.put(`${dir}1/init.mp4`, src, "video/mp4");
    await store.put(`${dir}1/seg-00001.m4s`, src, "video/mp4");
    await t.db.insertInto("storage_trash").values({ key: dir }).execute();
    await emptyTrash(t.db, store, logger);
    expect(await store.stat(`${dir}1/init.mp4`)).toBeNull();
    expect(await store.stat(`${dir}1/seg-00001.m4s`)).toBeNull();
    expect(
      await t.db.selectFrom("storage_trash").select("key").where("key", "=", dir).execute(),
    ).toEqual([]);
  });

  it("drops a trashed key a row uses again", async () => {
    const a = await stored();
    await t.db.insertInto("storage_trash").values({ key: a.key }).execute();
    await emptyTrash(t.db, store, logger);
    expect(
      await t.db.selectFrom("storage_trash").select("key").where("key", "=", a.key).execute(),
    ).toEqual([]);
    expect(await store.stat(a.key)).not.toBeNull();
  });

  it("never gives a new file a key still waiting in the trash", async () => {
    const mediaId = randomUUID();
    const key = renditionKey(mediaId, profile.id, profile.revision, "mp4");
    const deps = { db: t.db };
    expect(await freeKey(deps, key)).toBe(key);
    await t.db.insertInto("storage_trash").values({ key }).execute();
    expect(await freeKey(deps, key)).toBe(
      `media/${mediaId}/${profile.id}-${profile.revision}.2.mp4`,
    );
  });

  it("takes the next number while that one waits in the trash too", async () => {
    const stem = `media/${randomUUID()}/${profile.id}-${profile.revision}`;
    await t.db
      .insertInto("storage_trash")
      .values([{ key: `${stem}.mp4` }, { key: `${stem}.2.mp4` }])
      .execute();
    expect(await freeKey({ db: t.db }, `${stem}.mp4`)).toBe(`${stem}.3.mp4`);
  });
});
