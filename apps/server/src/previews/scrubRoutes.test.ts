import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LibraryItem, PublicItem } from "@uroboros/contract";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { seedEntry, type SeededEntry } from "../../test/library.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { createStore, type MediaStore } from "../storage/index.ts";
import { scrubSheetKey } from "./scrub.ts";

/** Serving scrub previews (docs/library.md "Scrub previews"): the index and its grids. */

const logger = pino({ level: "silent" });
let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let store: MediaStore;
let alice: SignedIn;
let bob: SignedIn;
let carol: SignedIn;
let film: SeededEntry;
const CODE = "scrubcodexxxxxxxxxxxxx";

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
  store = createStore({ kind: "filesystem", root: await mkdtemp(join(tmpdir(), "uroboros-sc-")) });
  alice = await signedIn(t.db, { username: "scalice" });
  bob = await signedIn(t.db, { username: "scbob" });
  carol = await signedIn(t.db, { username: "sccarol" });
  film = await seedEntry(t.db, alice.userId, { title: "Scrubbed film" });
  const share = await t.db
    .insertInto("shares")
    .values({ owner_id: alice.userId, entry_id: film.entryId, mode: "people" })
    .returning("id")
    .executeTakeFirstOrThrow();
  await t.db
    .insertInto("share_people")
    .values({ share_id: share.id, user_id: carol.userId })
    .execute();
  await t.db
    .insertInto("shares")
    .values({ owner_id: alice.userId, entry_id: film.entryId, mode: "link", code: CODE })
    .execute();
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const app = () =>
  createApp({ db: t.db, version: "t", logger, downloads: h.ctx, store }, { webDist: null });
const as = (who: SignedIn, path: string) => asUser(app(), who).request(path);
const anon = (path: string) => app().request(path);

const mine = () => `/api/library/${film.entryId}`;
const linked = () => `/api/public/s/${CODE}/items/${film.entryId}`;

/** Makes the film's scrub previews: 27 stills of 320x180, a still every 10 s, in two grids. */
async function scrubbed() {
  const src = join(await mkdtemp(join(tmpdir(), "uroboros-sc-src-")), "g");
  for (const n of [0, 1]) {
    await writeFile(src, `grid ${String(n)}`);
    await store.put(scrubSheetKey(film.mediaId, n), src, "image/jpeg");
  }
  await t.db
    .insertInto("scrub_previews")
    .values({
      media_id: film.mediaId,
      every_seconds: 10,
      frames: 27,
      width: 320,
      height: 180,
      sheets: 2,
      bytes: 12,
    })
    .onConflict((oc) => oc.column("media_id").doNothing())
    .execute();
}

describe("a video's scrub previews", () => {
  it("are offered by neither the item nor its routes until they are made", async () => {
    await t.db.deleteFrom("scrub_previews").where("media_id", "=", film.mediaId).execute();
    const item = LibraryItem.parse(await (await as(alice, mine())).json());
    expect(item.scrubUrl).toBeNull();
    expect((await as(alice, `${mine()}/scrub.vtt`)).status).toBe(404);
    expect((await as(alice, `${mine()}/scrub/0`)).status).toBe(404);
    const shared = PublicItem.parse(await (await anon(linked())).json());
    expect(shared.scrubUrl).toBeNull();
    expect((await anon(`${linked()}/scrub.vtt`)).status).toBe(404);
  });

  it("serve their index and grids to the owner and whoever it is shared with", async () => {
    await scrubbed();
    const item = LibraryItem.parse(await (await as(alice, mine())).json());
    expect(item.scrubUrl).toBe(`${mine()}/scrub.vtt`);
    const index = await as(carol, `${mine()}/scrub.vtt`);
    expect(index.status).toBe(200);
    expect(index.headers.get("content-type")).toMatch(/^text\/vtt/);
    const vtt = await index.text();
    expect(
      vtt.startsWith("WEBVTT\n\n00:00:00.000 --> 00:00:10.000\nscrub/0#xywh=0,0,320,180"),
    ).toBe(true);
    expect(vtt).toContain("00:04:20.000 --> 00:04:30.000\nscrub/1#xywh=320,0,320,180");
    const grid = await as(alice, `${mine()}/scrub/1`);
    expect(grid.status).toBe(200);
    expect(grid.headers.get("content-type")).toBe("image/jpeg");
    expect(await grid.text()).toBe("grid 1");
  });

  it("are no one else's, and have no grid past the last", async () => {
    await scrubbed();
    expect((await as(bob, `${mine()}/scrub.vtt`)).status).toBe(404);
    expect((await as(bob, `${mine()}/scrub/0`)).status).toBe(404);
    expect((await as(alice, `${mine()}/scrub/2`)).status).toBe(404);
  });

  it("serve a public link's viewers under the link", async () => {
    await scrubbed();
    const item = PublicItem.parse(await (await anon(linked())).json());
    expect(item.scrubUrl).toBe(`${linked()}/scrub.vtt`);
    const index = await anon(`${linked()}/scrub.vtt`);
    expect(index.status).toBe(200);
    // Relative to the index, so the same cues lead to the link's grids.
    expect(await index.text()).toContain("scrub/0#xywh=0,0,320,180");
    expect(await (await anon(`${linked()}/scrub/0`)).text()).toBe("grid 0");
    expect(
      (await anon(`/api/public/s/wrongcodexxxxxxxxxxxxx/items/${film.entryId}/scrub.vtt`)).status,
    ).toBe(404);
  });
});
