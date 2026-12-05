import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb } from "../../test/testDb.ts";
import { createStore } from "./index.ts";
import { emptyTrash } from "./reaper.ts";

/**
 * A stored file whose row comes to point at another goes to the trash, for the reaper to delete
 * unless some row still uses it (docs/automation.md "The reaper"): above all an earlier release's
 * folder paths, which a video fetched again replaces with the fixed keys (docs/downloads.md
 * "Storage"). A key that stays, or is cleared, is left as it was.
 */

let t: TestDb;
let root: string;

beforeAll(async () => {
  t = await TestDb.create();
  root = await mkdtemp(join(tmpdir(), "uroboros-trash-"));
});
afterAll(async () => {
  await t.close();
  await rm(root, { recursive: true, force: true });
});

const trashed = async (keys: string[]) =>
  (await t.db.selectFrom("storage_trash").select("key").where("key", "in", keys).execute())
    .map((r) => r.key)
    .sort();

/** A media row whose sidecars have an earlier release's folder paths; returns its id and keys. */
async function oldMedia() {
  const dir = `Channel/2026-01-01 Title [${randomUUID()}]`;
  const old = {
    thumbnail_key: `${dir}/Title.jpg`,
    info_key: `${dir}/Title.info.json`,
    preview_key: `.previews/${randomUUID()}.mp4`,
  };
  const { id } = await t.db
    .insertInto("media")
    .values({
      extractor: "youtube",
      video_id: randomUUID(),
      title: "Title",
      duration: 10,
      chapters: "[]",
      ...old,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return { id, old };
}

describe("a replaced file's key", () => {
  it("goes to the trash when a media's thumbnail, .info.json or preview is stored anew", async () => {
    const { id, old } = await oldMedia();
    await t.db
      .updateTable("media")
      .set({
        thumbnail_key: `media/${id}/thumbnail.jpg`,
        info_key: `media/${id}/info.json`,
        preview_key: `.previews/${randomUUID()}.mp4`,
      })
      .where("id", "=", id)
      .execute();
    expect(await trashed(Object.values(old))).toEqual(Object.values(old).sort());
  });

  it("stays out of the trash while it is kept, or when it is cleared", async () => {
    const { id, old } = await oldMedia();
    await t.db
      .updateTable("media")
      .set({ thumbnail_key: old.thumbnail_key, info_key: null, title: "Renamed" })
      .where("id", "=", id)
      .execute();
    expect(await trashed(Object.values(old))).toEqual([]);
  });

  it("goes to the trash when a subtitle is stored anew under another key", async () => {
    const { id } = await oldMedia();
    const old = `Channel/2026-01-01 Title [${randomUUID()}]/Title.en.vtt`;
    await t.db
      .insertInto("subtitles")
      .values({ media_id: id, lang: "en", storage_key: old })
      .execute();
    await t.db
      .updateTable("subtitles")
      .set({ storage_key: `media/${id}/subs/en.vtt` })
      .where("media_id", "=", id)
      .execute();
    expect(await trashed([old, `media/${id}/subs/en.vtt`])).toEqual([old]);
  });

  it("leaves the reaper the old file to delete and the new one in place", async () => {
    const store = createStore({ kind: "filesystem", root });
    const { id, old } = await oldMedia();
    const now = `media/${id}/thumbnail.jpg`;
    await store.putBytes(old.thumbnail_key, Buffer.from("old"), "image/jpeg");
    await store.putBytes(now, Buffer.from("new"), "image/jpeg");
    await t.db.updateTable("media").set({ thumbnail_key: now }).where("id", "=", id).execute();
    await emptyTrash(t.db, store, pino({ enabled: false }));
    expect(await store.stat(old.thumbnail_key)).toBeNull();
    expect(await store.stat(now)).toEqual({ size: 3 });
  });
});
