import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb } from "../../test/testDb.ts";
import { TestS3 } from "../../test/testS3.ts";
import { insertUser } from "../../test/users.ts";
import { listSharedWithMe } from "../sharing/shared.ts";
import type { StorageConfig } from "../storage/config.ts";
import { createStore } from "../storage/index.ts";
import {
  CHANNELS,
  DEMO_NOW,
  PREVIEW_PLAYLIST,
  VIDEOS,
  WATCH_VIDEO_ID,
  channelOf,
} from "./catalog.ts";
import { type DemoAssets, type DemoFile, type DemoIds, type Facts, seedDemo } from "./seed.ts";

const VIDEO: Facts = {
  video_codec: "vp9",
  audio_codec: "opus",
  width: 854,
  height: 480,
  duration: 60,
  video_codecs: "vp09.00.30.08",
  audio_codecs: "opus",
};
const AUDIO: Facts = { ...VIDEO, video_codec: null, width: null, height: null, video_codecs: null };

let testDb: TestDb;
let config: StorageConfig;
let scratch: string;
let ids: DemoIds;
let adminId: string;

/** Stand-ins for what `generate.ts` makes with ffmpeg: a few bytes per file. */
async function fixtureAssets(dir: string): Promise<DemoAssets> {
  const file = async (name: string) => {
    const path = join(dir, name);
    await writeFile(path, `fixture ${name}`);
    return path;
  };
  const media = new Map<string, DemoFile>();
  const thumbnails = new Map<string, string>();
  for (const v of VIDEOS) {
    const audio = channelOf(v.channelId).kind !== "video";
    const ext = channelOf(v.channelId).kind === "music" ? "mp3" : audio ? "opus" : "webm";
    const facts = { ...(audio ? AUDIO : VIDEO), duration: v.duration };
    media.set(v.id, { path: await file(`${v.id}.${ext}`), ext, facts });
    thumbnails.set(v.id, await file(`${v.id}.jpg`));
  }
  media.set("upload-ridge-hike", {
    path: await file("upload.webm"),
    ext: "webm",
    facts: VIDEO,
  });
  thumbnails.set("upload-ridge-hike", await file("upload.jpg"));
  return {
    media,
    thumbnails,
    subtitles: await file("watch.en.vtt"),
    previewThumbnails: new Map(
      PREVIEW_PLAYLIST.entries.map((e) => [e.id, "data:image/jpeg;base64,AA=="]),
    ),
  };
}

beforeAll(async () => {
  testDb = await TestDb.create();
  config = await TestS3.bucket();
  scratch = await mkdtemp(join(tmpdir(), "uroboros-demo-test-"));
  adminId = await insertUser(testDb.db, { username: "maya", role: "admin" });
  ids = await seedDemo(
    { db: testDb.db, store: createStore(config), storage: config },
    await fixtureAssets(scratch),
    "maya",
  );
}, 120_000);

afterAll(async () => {
  await testDb.close();
  await rm(scratch, { recursive: true, force: true });
});

describe("the demo seed (README and docs screenshots)", () => {
  it("puts every sample video and the upload in the admin's library, files stored", async () => {
    const rows = await testDb.db
      .selectFrom("library_entries as e")
      .innerJoin("renditions as r", "r.id", "e.rendition_id")
      .innerJoin("media as m", "m.id", "e.media_id")
      .select(["m.video_id", "m.thumbnail_key", "r.storage_key"])
      .where("e.user_id", "=", adminId)
      .execute();
    expect(rows).toHaveLength(VIDEOS.length + 1);
    const store = createStore(config);
    for (const row of rows) {
      expect(await store.stat(row.storage_key), row.video_id).not.toBeNull();
      expect(row.thumbnail_key, row.video_id).not.toBeNull();
      expect(await store.stat(row.thumbnail_key ?? ""), row.video_id).not.toBeNull();
    }
  });

  it("records sizes a real download of that length would have, not the stand-in files'", async () => {
    const watch = await testDb.db
      .selectFrom("renditions as r")
      .innerJoin("media as m", "m.id", "r.media_id")
      .select(["r.size_bytes", "m.duration"])
      .where("m.video_id", "=", WATCH_VIDEO_ID)
      .executeTakeFirstOrThrow();
    // Around 3 Mbit/s for a 1080p video.
    expect(Number(watch.size_bytes)).toBeGreaterThan((watch.duration ?? 0) * 300_000);
  });

  it("hands over ids that lead to the admin's things", async () => {
    expect(ids.now).toBe(DEMO_NOW.toISOString());
    const watch = await testDb.db
      .selectFrom("library_entries as e")
      .innerJoin("media as m", "m.id", "e.media_id")
      .innerJoin("renditions as r", "r.id", "e.rendition_id")
      .select(["e.user_id", "m.video_id", "m.chapters", "r.skip_segments"])
      .where("e.id", "=", ids.watchEntryId)
      .executeTakeFirstOrThrow();
    expect(watch).toMatchObject({ user_id: adminId, video_id: WATCH_VIDEO_ID });
    expect(watch.chapters).toHaveLength(5);
    expect(watch.skip_segments).toHaveLength(4);
    const playlist = await testDb.db
      .selectFrom("playlists")
      .select("user_id")
      .where("id", "=", ids.playlistId)
      .executeTakeFirstOrThrow();
    expect(playlist.user_id).toBe(adminId);
    const link = await testDb.db
      .selectFrom("shares")
      .select(["owner_id", "mode"])
      .where("code", "=", ids.publicCode)
      .executeTakeFirstOrThrow();
    expect(link).toEqual({ owner_id: adminId, mode: "link" });
    expect(CHANNELS.length).toBeGreaterThan(0);
  });

  it("leaves a pasted playlist waiting for the admin's pick, unexpired", async () => {
    const request = await testDb.db
      .selectFrom("download_requests")
      .select(["user_id", "state", "entries", sql<boolean>`expires_at > now()`.as("future")])
      .where("id", "=", ids.requestId)
      .executeTakeFirstOrThrow();
    expect(request).toMatchObject({ user_id: adminId, state: "choosing", future: true });
    const groups = request.entries as { entries: unknown[] }[];
    expect(groups[0]?.entries).toHaveLength(PREVIEW_PLAYLIST.entries.length);
  });

  it("gives the admin things shared by other people", async () => {
    expect((await listSharedWithMe(testDb.db, adminId)).length).toBeGreaterThanOrEqual(2);
  });

  it("gives the running server nothing to act on: no jobs, no checks due, nothing dispatched", async () => {
    const jobs = await testDb.db.selectFrom("jobs").select("id").execute();
    expect(jobs).toEqual([]);
    const due = await testDb.db
      .selectFrom("subscriptions")
      .select("id")
      .where("next_check_at", "is not", null)
      .execute();
    expect(due).toEqual([]);
    const subscriptions = await testDb.db.selectFrom("subscriptions").select("id").execute();
    expect(subscriptions.length).toBeGreaterThan(0);
    const dispatched = await testDb.db
      .selectFrom("downloads")
      .select("id")
      .where("state", "in", ["queued", "running"])
      .where("dispatched_at", "is not", null)
      .execute();
    expect(dispatched).toEqual([]);
  });
});
