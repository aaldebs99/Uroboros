import type { OpenAPIHono } from "@hono/zod-openapi";
import { BULK_MAX, LibraryItem } from "@uroboros/contract";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { seedEntry, seedProfileless } from "../../test/library.ts";
import { channelKey } from "./channelKey.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";

/**
 * Several library entries at once, all or nothing (docs/library.md#editing-several-at-once): each
 * entry's own patch, or removing them, refused whole when one id is not the caller's.
 */

const logger = pino({ level: "silent" });
let t: TestDb;
let alice: SignedIn;
let bob: SignedIn;

beforeAll(async () => {
  t = await TestDb.create();
  alice = await signedIn(t.db, { username: "lbalice" });
  bob = await signedIn(t.db, { username: "lbbob" });
});
afterAll(async () => {
  await t.close();
});

const appFor = () => createApp({ db: t.db, version: "t", logger }, { webDist: null });
const app = (s: SignedIn): OpenAPIHono => asUser(appFor(), s);
const post = (target: OpenAPIHono, path: string, json: unknown) =>
  target.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(json),
  });
const edit = (s: SignedIn, items: unknown) => post(app(s), "/api/library/bulk/edit", { items });
const remove = (s: SignedIn, ids: string[]) => post(app(s), "/api/library/bulk/delete", { ids });
const item = async (s: SignedIn, id: string) => {
  const res = await app(s).request(`/api/library/${id}`);
  expect(res.status).toBe(200);
  return LibraryItem.parse(await res.json());
};
const entry = async (s: SignedIn) => (await seedEntry(t.db, s.userId)).entryId;
const exists = async (id: string) =>
  (await t.db
    .selectFrom("library_entries")
    .select("id")
    .where("id", "=", id)
    .executeTakeFirst()) !== undefined;

describe("POST /api/library/bulk/edit", () => {
  it("applies each entry's own patch: a channel of one's own, tags, Keep and watched", async () => {
    const [a, b] = [await entry(alice), await entry(alice)];
    const res = await edit(alice, [
      { id: a, patch: { details: { creator: "My Channel" }, tags: ["live", "music"], kept: true } },
      { id: b, patch: { watched: true } },
    ]);
    expect(res.status).toBe(204);
    expect(await item(alice, a)).toMatchObject({
      channel: "My Channel",
      edited: true,
      tags: ["live", "music"],
      kept: true,
      progress: null,
    });
    expect(await item(alice, b)).toMatchObject({ tags: [], kept: false });
    expect((await item(alice, b)).progress?.watched).toBe(true);
  });

  it("puts the caller's own uploads in their channel of the name given, together", async () => {
    const there = await seedEntry(t.db, alice.userId, {
      videoId: "lb-chan",
      media: { channel: "Blender" },
    });
    const ups = [
      await seedProfileless(t.db, alice.userId, { channel: "A", uploadedBy: alice.userId }),
      await seedProfileless(t.db, alice.userId, { channel: "B", uploadedBy: alice.userId }),
    ];
    const res = await edit(
      alice,
      ups.map((u) => ({ id: u.entryId, patch: { details: { creator: "blender" } } })),
    );
    expect(res.status).toBe(204);
    const key = (await item(alice, there.entryId)).channelKey;
    expect(key).toBe(channelKey("youtube", null, "Blender"));
    for (const u of ups) {
      expect(await item(alice, u.entryId)).toMatchObject({ channel: "Blender", channelKey: key });
    }
  });

  it("marks unwatched, starting each over, and clears tags and Keep", async () => {
    const a = await entry(alice);
    await edit(alice, [{ id: a, patch: { tags: ["x"], kept: true, watched: true } }]);
    expect(
      (await edit(alice, [{ id: a, patch: { tags: [], kept: false, watched: false } }])).status,
    ).toBe(204);
    const shown = await item(alice, a);
    expect(shown).toMatchObject({ tags: [], kept: false });
    expect(shown.progress).toMatchObject({ watched: false, position: 0 });
  });

  it("changes nothing when one id is not the caller's (404)", async () => {
    const mine = await entry(alice);
    const theirs = await entry(bob);
    const res = await edit(alice, [
      { id: mine, patch: { tags: ["kept-out"] } },
      { id: theirs, patch: { tags: ["kept-out"] } },
    ]);
    expect(res.status).toBe(404);
    expect((await item(alice, mine)).tags).toEqual([]);
    expect((await item(bob, theirs)).tags).toEqual([]);
  });

  it("refuses an id twice, more than the most at once, or a patch with nothing in it (400)", async () => {
    const a = await entry(alice);
    expect(
      (
        await edit(alice, [
          { id: a, patch: { kept: true } },
          { id: a, patch: { kept: false } },
        ])
      ).status,
    ).toBe(400);
    const many = Array.from({ length: BULK_MAX + 1 }, () => ({
      id: crypto.randomUUID(),
      patch: { kept: true },
    }));
    expect((await edit(alice, many)).status).toBe(400);
    expect((await edit(alice, [{ id: a, patch: {} }])).status).toBe(400);
  });

  it("is refused without a session", async () => {
    const a = await entry(alice);
    const res = await post(appFor(), "/api/library/bulk/edit", {
      items: [{ id: a, patch: { kept: true } }],
    });
    expect(res.status).toBe(401);
  });
});

describe("POST /api/library/bulk/delete", () => {
  it("removes each of the caller's entries", async () => {
    const [a, b, kept] = [await entry(alice), await entry(alice), await entry(alice)];
    expect((await remove(alice, [a, b])).status).toBe(204);
    expect([await exists(a), await exists(b), await exists(kept)]).toEqual([false, false, true]);
  });

  it("removes none when one id is not the caller's (404)", async () => {
    const mine = await entry(alice);
    const theirs = await entry(bob);
    expect((await remove(alice, [mine, theirs])).status).toBe(404);
    expect([await exists(mine), await exists(theirs)]).toEqual([true, true]);
  });
});
