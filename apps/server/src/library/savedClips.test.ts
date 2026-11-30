import type { OpenAPIHono } from "@hono/zod-openapi";
import { LibraryItem, SavedClip, SaveClipAnswer } from "@uroboros/contract";
import { pino } from "pino";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { seedClip } from "../../test/clips.ts";
import { seedEntry } from "../../test/library.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";

/**
 * Saved clips (docs/sharing.md#clips): a range of a video in the person's own library, kept to
 * open again from Library › Clips, saved by Save clip or by sharing it.
 */

const logger = pino({ level: "silent" });
let t: TestDb;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
});
afterAll(async () => {
  await t.close();
});

const person = () => signedIn(t.db, { username: `sc${String(++n)}` });
const app = (s: SignedIn, clipsEnabled = true): OpenAPIHono =>
  asUser(createApp({ db: t.db, version: "t", logger }, { webDist: null, clipsEnabled }), s);
const send = (a: OpenAPIHono, method: string, path: string, json?: unknown) =>
  a.request(path, {
    method,
    ...(json === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(json) }),
  });
const save = (s: SignedIn, entryId: string, range: unknown, clipsEnabled = true) =>
  send(app(s, clipsEnabled), "POST", `/api/library/${entryId}/clips`, range);
const clips = async (s: SignedIn) => {
  const res = await app(s).request("/api/library/clips");
  expect(res.status).toBe(200);
  return z.array(SavedClip).parse(await res.json());
};
const saved = async (res: Response) => SavedClip.parse(await res.json());
/** A save's answer: the clip, and whether this save made it. */
const answered = async (res: Response) => SaveClipAnswer.parse(await res.json());

describe("saving a clip", () => {
  it("keeps a range of the person's own video, listed with its video", async () => {
    const alice = await person();
    const e = await seedEntry(t.db, alice.userId, { title: "Holiday" });
    const res = await save(alice, e.entryId, { start: 62, end: 90 });
    expect(res.status).toBe(201);
    const { clip, created } = await answered(res);
    expect(created).toBe(true);
    expect(clip).toMatchObject({ start: 62, end: 90, name: null });
    expect(await clips(alice)).toEqual([
      expect.objectContaining({
        id: clip.id,
        start: 62,
        end: 90,
        name: null,
        entry: expect.objectContaining({ id: e.entryId, title: "Holiday" }) as unknown,
      }),
    ]);
  });

  it("checks the range against the file's own length first, as a copy does", async () => {
    const alice = await person();
    const fileLength = (renditionId: string, seconds: number) =>
      t.db
        .updateTable("renditions")
        .set({ duration: seconds })
        .where("id", "=", renditionId)
        .execute();
    // A plain file's link: the site gave no length, only the file's probe did.
    const e = await seedEntry(t.db, alice.userId);
    await t.db.updateTable("media").set({ duration: null }).where("id", "=", e.mediaId).execute();
    await fileLength(e.renditionId, 100);
    expect((await save(alice, e.entryId, { start: 62, end: 90 })).status).toBe(201);
    // The file is shorter than the site says: the file's length counts.
    const f = await seedEntry(t.db, alice.userId);
    await fileLength(f.renditionId, 80);
    expect((await save(alice, f.entryId, { start: 62, end: 90 })).status).toBe(400);
  });

  it("answers the clip already saved for the same range", async () => {
    const alice = await person();
    const e = await seedEntry(t.db, alice.userId);
    const first = (await answered(await save(alice, e.entryId, { start: 10, end: 20.0004 }))).clip;
    const again = await save(alice, e.entryId, { start: 10, end: 20 });
    expect(again.status).toBe(200);
    expect(await answered(again)).toEqual({ clip: first, created: false });
    expect(await clips(alice)).toHaveLength(1);
  });

  it("ends one a hair past the video's end at the end, and refuses one further out", async () => {
    const alice = await person();
    const e = await seedEntry(t.db, alice.userId);
    const res = await save(alice, e.entryId, { start: 90, end: 100.5 });
    expect(res.status).toBe(201);
    expect((await answered(res)).clip.end).toBe(100);
    expect((await save(alice, e.entryId, { start: 90, end: 102 })).status).toBe(400);
    expect((await save(alice, e.entryId, { start: 10, end: 10.5 })).status).toBe(400);
  });

  it("is only for the person's own video, and off while clips are", async () => {
    const [alice, bob] = [await person(), await person()];
    const e = await seedEntry(t.db, alice.userId);
    expect((await save(bob, e.entryId, { start: 1, end: 5 })).status).toBe(404);
    expect((await save(alice, e.entryId, { start: 1, end: 5 }, false)).status).toBe(409);
    expect(await clips(alice)).toEqual([]);
  });
});

describe("the person's clips", () => {
  it("are their own alone, newest first", async () => {
    const [alice, bob] = [await person(), await person()];
    const e = await seedEntry(t.db, alice.userId);
    const older = (await answered(await save(alice, e.entryId, { start: 1, end: 5 }))).clip;
    const newer = (await answered(await save(alice, e.entryId, { start: 6, end: 9 }))).clip;
    await save(bob, (await seedEntry(t.db, bob.userId)).entryId, { start: 1, end: 5 });
    expect((await clips(alice)).map((c) => c.id)).toEqual([newer.id, older.id]);
  });

  it("go with their video when it leaves the library", async () => {
    const alice = await person();
    const e = await seedEntry(t.db, alice.userId);
    await save(alice, e.entryId, { start: 1, end: 5 });
    expect((await send(app(alice), "DELETE", `/api/library/${e.entryId}`)).status).toBe(204);
    expect(await clips(alice)).toEqual([]);
  });

  it("are renamed apart from their video's title, and back to it", async () => {
    const [alice, bob] = [await person(), await person()];
    const e = await seedEntry(t.db, alice.userId, { title: "Holiday" });
    const { clip } = await answered(await save(alice, e.entryId, { start: 1, end: 5 }));
    const rename = (s: SignedIn, name: unknown) =>
      send(app(s), "PATCH", `/api/library/clips/${clip.id}`, { name });
    const named = await rename(alice, "  The beach  ");
    expect(named.status).toBe(200);
    expect((await saved(named)).name).toBe("The beach");
    const item = LibraryItem.parse(
      await (await app(alice).request(`/api/library/${e.entryId}`)).json(),
    );
    expect(item.title).toBe("Holiday");
    expect((await saved(await rename(alice, "   "))).name).toBeNull();
    await rename(alice, "Again");
    expect((await saved(await rename(alice, null))).name).toBeNull();
    expect((await rename(alice, "x".repeat(201))).status).toBe(400);
    expect((await rename(bob, "Mine now")).status).toBe(404);
    // Renaming works while clips are off, as removing does.
    const off = await send(app(alice, false), "PATCH", `/api/library/clips/${clip.id}`, {
      name: "Off",
    });
    expect(off.status).toBe(200);
  });

  it("are removed one at a time, by their owner alone", async () => {
    const [alice, bob] = [await person(), await person()];
    const e = await seedEntry(t.db, alice.userId);
    const { clip } = await answered(await save(alice, e.entryId, { start: 1, end: 5 }));
    const remove = (s: SignedIn) => send(app(s), "DELETE", `/api/library/clips/${clip.id}`);
    expect((await remove(bob)).status).toBe(404);
    expect((await remove(alice)).status).toBe(204);
    expect(await clips(alice)).toEqual([]);
    expect((await remove(alice)).status).toBe(404);
  });
});

describe("sharing a clip saves it", () => {
  const people = (...who: SignedIn[]) => ({
    people: who.map((p) => ({ kind: "user", id: p.userId })),
    expiresAt: null,
  });

  it("when the whole video is shared with people opened at it", async () => {
    const [alice, bob, carol] = [await person(), await person(), await person()];
    const e = await seedEntry(t.db, alice.userId);
    const path = `/api/shares/entry/${e.entryId}/people`;
    expect((await send(app(alice), "PUT", path, people(bob))).status).toBe(200);
    expect(await clips(alice)).toEqual([]);
    // Shared opened at the clip with someone new (Bob, reached already, is sent its address).
    const clip = { start: 62, end: 90 };
    const res = await send(app(alice), "PUT", path, { ...people(bob, carol), clip });
    expect(res.status).toBe(200);
    expect((await clips(alice)).map((c) => [c.entry.id, c.start, c.end])).toEqual([
      [e.entryId, 62, 90],
    ]);
  });

  it("not when a people-share with a clip reaches nobody", async () => {
    const alice = await person();
    const e = await seedEntry(t.db, alice.userId);
    const body = { ...people(), clip: { start: 62, end: 90 } };
    await send(app(alice), "PUT", `/api/shares/entry/${e.entryId}/people`, body);
    expect(await clips(alice)).toEqual([]);
  });

  it("when only the clip is shared, with people or by a link", async () => {
    const [alice, bob] = [await person(), await person()];
    const byPeople = await seedClip(t.db, alice.userId);
    const res = await send(
      app(alice),
      "PUT",
      `/api/shares/clip/${byPeople.exportId}/people`,
      people(bob),
    );
    expect(res.status).toBe(200);
    const byLink = await seedClip(t.db, alice.userId);
    const link = await send(app(alice), "PUT", `/api/shares/clip/${byLink.exportId}/link`, {
      allowDownload: false,
      expiresAt: null,
    });
    expect(link.status).toBe(200);
    expect((await clips(alice)).map((c) => [c.entry.id, c.start, c.end]).sort()).toEqual(
      [
        [byPeople.entryId, 62, 90],
        [byLink.entryId, 62, 90],
      ].sort(),
    );
  });

  it("not again when a share the person kept is only edited, after they removed the clip", async () => {
    const [alice, bob, carol] = [await person(), await person(), await person()];
    const removeAll = async () => {
      for (const c of await clips(alice)) {
        await send(app(alice), "DELETE", `/api/library/clips/${c.id}`);
      }
    };
    // Only the clip, with people: made, removed from Clips, then edited.
    const byPeople = await seedClip(t.db, alice.userId);
    const peoplePath = `/api/shares/clip/${byPeople.exportId}/people`;
    await send(app(alice), "PUT", peoplePath, people(bob));
    await removeAll();
    await send(app(alice), "PUT", peoplePath, people(bob, carol));
    await send(app(alice), "PUT", peoplePath, {
      ...people(bob),
      expiresAt: "2099-01-01T00:00:00.000Z",
    });
    expect(await clips(alice)).toEqual([]);
    // Only the clip, by a link: turned on, removed from Clips, then its settings changed.
    const byLink = await seedClip(t.db, alice.userId);
    const linkPath = `/api/shares/clip/${byLink.exportId}/link`;
    await send(app(alice), "PUT", linkPath, { allowDownload: false, expiresAt: null });
    await removeAll();
    await send(app(alice), "PUT", linkPath, { allowDownload: true, expiresAt: null });
    expect(await clips(alice)).toEqual([]);
    // The whole video at the clip: shared, removed from Clips, then edited reaching nobody new.
    const e = await seedEntry(t.db, alice.userId);
    const wholePath = `/api/shares/entry/${e.entryId}/people`;
    const clip = { start: 62, end: 90 };
    await send(app(alice), "PUT", wholePath, { ...people(bob), clip });
    await removeAll();
    await send(app(alice), "PUT", wholePath, { ...people(bob), clip });
    expect(await clips(alice)).toEqual([]);
    // Reaching someone new is sharing it again.
    await send(app(alice), "PUT", wholePath, { ...people(bob, carol), clip });
    expect((await clips(alice)).map((c) => [c.entry.id, c.start, c.end])).toEqual([
      [e.entryId, 62, 90],
    ]);
  });
});
