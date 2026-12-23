import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { seedEntry } from "../../test/library.ts";
import { TestDb } from "../../test/testDb.ts";
import { TestS3 } from "../../test/testS3.ts";
import type { StorageConfig } from "./config.ts";
import { scrubSheetKey } from "../previews/scrub.ts";
import { copyStore, referencedKeys } from "./copy.ts";
import { createStore, type MediaStore } from "./index.ts";

/**
 * Copying a library's files to another store (docs/downloads.md "Moving between S3 and a
 * filesystem"): every file a row points at, under the same key on the other side, and nothing else.
 */

let t: TestDb;
const folders: string[] = [];

beforeEach(async () => {
  t = await TestDb.create();
});
afterEach(async () => {
  await t.close();
  await Promise.all(folders.splice(0).map((f) => rm(f, { recursive: true, force: true })));
});

const tempFolder = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "uroboros-copy-"));
  folders.push(dir);
  return dir;
};
const folder = async (): Promise<StorageConfig> => ({
  kind: "filesystem",
  root: await tempFolder(),
});
const bucket = (): Promise<StorageConfig> => TestS3.bucket();

/** Each file holds its own key, so every one has its own size and contents. */
const put = (store: MediaStore, key: string) =>
  store.putBytes(key, Buffer.from(key), "application/octet-stream");

const text = async (store: MediaStore, key: string) =>
  new Response((await store.open(key)).body).text();

/** One file of every kind a row points at, stored in `store`; returns their keys. */
async function library(store: MediaStore): Promise<string[]> {
  const { userId } = await signedIn(t.db, { username: `u${randomUUID().slice(0, 8)}` });
  const videoId = randomUUID();
  const e = await seedEntry(t.db, userId, {
    videoId,
    thumbnail: true,
    storageKey: `media/${videoId}/p-r.mp4`,
  });
  const media = await t.db
    .updateTable("media")
    .set({
      info_key: `media/${e.mediaId}/info.json`,
      preview_key: `media/${e.mediaId}/preview.mp4`,
    })
    .where("id", "=", e.mediaId)
    .returning(["thumbnail_key", "info_key", "preview_key"])
    .executeTakeFirstOrThrow();
  const subtitle = `media/${e.mediaId}/subs/en.vtt`;
  await t.db
    .insertInto("subtitles")
    .values({ media_id: e.mediaId, lang: "en", storage_key: subtitle, size_bytes: 1 })
    .execute();
  const upload = (state: "receiving" | "processing" | "failed", thumbnail: string | null) => ({
    user_id: userId,
    filename: "home.mp4",
    size_bytes: 16,
    part_bytes: 8,
    ext: "mp4",
    title: "Home",
    creator: "Me",
    storage_key: `media/${randomUUID()}/upload.mp4`,
    store_upload_id: "u1",
    thumbnail_key: thumbnail,
    state,
  });
  const filing = upload("processing", `media/${randomUUID()}/thumbnail-0a1b2c3d.jpg`);
  // Still arriving, its file is parts the store hasn't put together (and it can't finish across
  // a move); a failed one's files are dropped. Neither has a file to copy.
  const arriving = upload("receiving", `media/${randomUUID()}/thumbnail-1a1b2c3d.jpg`);
  const failed = upload("failed", `media/${randomUUID()}/thumbnail-2a1b2c3d.jpg`);
  await t.db.insertInto("uploads").values([filing, arriving, failed]).execute();
  const copy = `.exports/${randomUUID()}.mp4`;
  await t.db
    .insertInto("exports")
    .values({
      user_id: userId,
      entry_id: e.entryId,
      rendition_id: e.renditionId,
      cuts: "[]",
      state: "done",
      storage_key: copy,
      size_bytes: 1,
      finished_at: new Date(),
    })
    .execute();
  await t.db
    .insertInto("scrub_previews")
    .values({
      media_id: e.mediaId,
      every_seconds: 10,
      frames: 30,
      width: 320,
      height: 180,
      sheets: 2,
      bytes: 2,
    })
    .execute();
  const live = `.stream-channels/${randomUUID()}/live.jpg`;
  await t.db
    .insertInto("stream_channels")
    .values({
      user_id: userId,
      channel_key: "twitch:c1",
      site: "twitch",
      name: "c1",
      live_url: "https://www.twitch.tv/c1",
      live_thumbnail_key: live,
    })
    .execute();
  const keys = [
    `media/${videoId}/p-r.mp4`,
    media.thumbnail_key ?? "",
    media.info_key ?? "",
    media.preview_key ?? "",
    subtitle,
    filing.storage_key,
    filing.thumbnail_key ?? "",
    copy,
    live,
    scrubSheetKey(e.mediaId, 0),
    scrubSheetKey(e.mediaId, 1),
  ];
  for (const key of keys) await put(store, key);
  // Short-lived files no row points at: a stream's parts, a playback session's segments.
  await put(store, `.streams/${randomUUID()}/seg-0.m4s`);
  await put(store, `.transcodes/${randomUUID()}/1/init.mp4`);
  return keys;
}

const sizeOf = (keys: string[]) => keys.reduce((n, k) => n + Buffer.byteLength(k), 0);

describe("referencedKeys", () => {
  it("lists every file a row points at once, and no upload still arriving or failed", async () => {
    const keys = await library(createStore(await folder()));
    expect((await referencedKeys(t.db)).sort()).toEqual([...keys].sort());
  });
});

describe.each([
  ["S3 to a filesystem", bucket, folder],
  ["a filesystem to S3", folder, bucket],
] as const)("copying from %s", (_, source, target) => {
  it("copies every file a row points at under its own key, and nothing else", async () => {
    const from = createStore(await source());
    const to = createStore(await target());
    const keys = await library(from);
    const result = await copyStore({ db: t.db, from, to, workDir: await tempFolder() });
    expect(result).toEqual({
      copied: keys.length,
      bytes: sizeOf(keys),
      present: 0,
      missing: [],
      failed: [],
    });
    for (const key of keys) expect(await text(to, key), key).toBe(key);
    expect(await referencedKeys(t.db)).toHaveLength(keys.length);
  });

  it("copies nothing the second time, every file already there", async () => {
    const from = createStore(await source());
    const to = createStore(await target());
    const keys = await library(from);
    const workDir = await tempFolder();
    await copyStore({ db: t.db, from, to, workDir });
    expect(await copyStore({ db: t.db, from, to, workDir })).toEqual({
      copied: 0,
      bytes: 0,
      present: keys.length,
      missing: [],
      failed: [],
    });
  });
});

describe("copyStore", () => {
  it("copies again a file whose copy has another size", async () => {
    const from = createStore(await bucket());
    const to = createStore(await folder());
    const keys = await library(from);
    const workDir = await tempFolder();
    await copyStore({ db: t.db, from, to, workDir });
    const [first = ""] = keys;
    await to.putBytes(first, Buffer.from("cut short"), "video/mp4");
    const again = await copyStore({ db: t.db, from, to, workDir });
    expect(again).toMatchObject({ copied: 1, present: keys.length - 1 });
    expect(await text(to, first)).toBe(first);
  });

  it("names a file the source lacks and copies the rest", async () => {
    const from = createStore(await folder());
    const to = createStore(await bucket());
    const keys = await library(from);
    const [gone = ""] = keys;
    await from.delete(gone);
    const result = await copyStore({ db: t.db, from, to, workDir: await tempFolder() });
    expect(result).toMatchObject({ copied: keys.length - 1, missing: [gone], failed: [] });
    expect(await to.stat(gone)).toBeNull();
  });

  it("only counts what it would copy in a dry run", async () => {
    const from = createStore(await bucket());
    const to = createStore(await folder());
    const keys = await library(from);
    const result = await copyStore({
      db: t.db,
      from,
      to,
      workDir: await tempFolder(),
      dryRun: true,
    });
    expect(result).toMatchObject({ copied: keys.length, bytes: sizeOf(keys), present: 0 });
    for (const key of keys) expect(await to.stat(key), key).toBeNull();
  });
});
