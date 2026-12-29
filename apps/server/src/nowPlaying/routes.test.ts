import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { NowPlayingAnswer, PlayingClaim } from "@uroboros/contract";
import { sql } from "kysely";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { nextMessage, testBus } from "../../test/bus.ts";
import { seedEntry } from "../../test/library.ts";
import { linkView, seedStream } from "../../test/streams.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { createStore, type MediaStore } from "../storage/index.ts";
import { createView } from "../streams/views.ts";

/** What a person is playing, for their other devices (docs/library.md "Mini player"). */

const logger = pino({ level: "silent" });
let t: TestDb;
let store: MediaStore;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  store = createStore({
    kind: "filesystem",
    root: await mkdtemp(join(tmpdir(), "uroboros-playing-")),
  });
});
afterAll(async () => {
  await t.close();
});

const user = () => signedIn(t.db, { username: `np${String(++n)}` });
const app = (s: SignedIn): OpenAPIHono =>
  asUser(createApp({ db: t.db, version: "t", logger }, { webDist: null }), s);
const send = (s: SignedIn, method: string, path: string, json?: unknown) =>
  app(s).request(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });

async function playing(s: SignedIn) {
  const res = await send(s, "GET", "/api/me/playing");
  expect(res.status).toBe(200);
  return NowPlayingAnswer.parse(await res.json()).playing;
}

const claimOf = (source: unknown, position = 0, deviceId = "laptop") => ({
  deviceId,
  source,
  position,
  duration: 100,
});

async function claim(s: SignedIn, body: unknown): Promise<string> {
  const res = await send(s, "POST", "/api/me/playing", body);
  expect(res.status).toBe(201);
  return PlayingClaim.parse(await res.json()).id;
}

const item = (entryId: string) => ({ kind: "item", entryId });

describe("what a person is playing", () => {
  it("is nothing until something plays, then the entry, where it is", async () => {
    const me = await user();
    expect(await playing(me)).toBeNull();
    const { entryId } = await seedEntry(t.db, me.userId, { title: "A video", thumbnail: true });
    const id = await claim(me, claimOf(item(entryId), 12));
    expect(await playing(me)).toEqual({
      id,
      deviceId: "laptop",
      source: { kind: "item", entryId },
      title: "A video",
      thumbnailUrl: expect.stringContaining(`/api/library/${entryId}/thumbnail`) as unknown,
      position: 12,
      duration: 100,
    });
    const put = await send(me, "PUT", `/api/me/playing/${id}`, { position: 30, duration: 100 });
    expect(put.status).toBe(204);
    expect((await playing(me))?.position).toBe(30);
  });

  it("is a person's own", async () => {
    const [me, other] = [await user(), await user()];
    const { entryId } = await seedEntry(t.db, me.userId);
    const id = await claim(me, claimOf(item(entryId), 5));
    expect(await playing(other)).toBeNull();
    const body = { position: 50, duration: 100 };
    expect((await send(other, "PUT", `/api/me/playing/${id}`, body)).status).toBe(404);
    expect((await send(other, "DELETE", `/api/me/playing/${id}`)).status).toBe(404);
    expect((await playing(me))?.position).toBe(5);
    // Nor may they claim an entry they can't see.
    expect((await send(other, "POST", "/api/me/playing", claimOf(item(entryId)))).status).toBe(404);
  });

  it("is the last to start: an earlier device's reports and close change nothing", async () => {
    const me = await user();
    const first = await seedEntry(t.db, me.userId, { title: "First" });
    const second = await seedEntry(t.db, me.userId, { title: "Second" });
    const old = await claim(me, claimOf(item(first.entryId), 5));
    const now = await claim(me, claimOf(item(second.entryId), 7, "phone"));
    expect(now).not.toBe(old);
    const late = await send(me, "PUT", `/api/me/playing/${old}`, { position: 60, duration: 100 });
    expect(late.status).toBe(404);
    expect((await send(me, "DELETE", `/api/me/playing/${old}`)).status).toBe(404);
    expect(await playing(me)).toMatchObject({ id: now, title: "Second", position: 7 });
    expect((await send(me, "DELETE", `/api/me/playing/${now}`)).status).toBe(204);
    expect(await playing(me)).toBeNull();
  });

  it("keeps a stream by its link, which outlives its view", async () => {
    const me = await user();
    const viewId = await createView(t.db, me.userId, "https://www.twitch.tv/somebody");
    const live = await seedStream(t.db, store, { mode: "live" });
    // Still probing: there is nothing playing to claim.
    const source = { kind: "stream", viewId };
    expect((await send(me, "POST", "/api/me/playing", claimOf(source))).status).toBe(409);
    await linkView(t.db, viewId, live);
    await claim(me, { ...claimOf(source), duration: null });
    await t.db.deleteFrom("stream_views").where("id", "=", viewId).execute();
    expect(await playing(me)).toMatchObject({
      source: { kind: "stream", url: "https://www.twitch.tv/somebody", live: true },
      title: expect.stringMatching(/^Stream /) as unknown,
      duration: null,
    });
    const other = await user();
    const theirs = await createView(t.db, me.userId, "https://www.twitch.tv/somebody");
    const res = await send(
      other,
      "POST",
      "/api/me/playing",
      claimOf({ kind: "stream", viewId: theirs }),
    );
    expect(res.status).toBe(404);
  });

  it("is offered for a week, a live stream for twelve hours", async () => {
    const me = await user();
    const { entryId } = await seedEntry(t.db, me.userId);
    const age = (hours: number) =>
      t.db
        .updateTable("now_playing")
        .set({ updated_at: sql<Date>`now() - make_interval(hours => ${hours})` })
        .where("user_id", "=", me.userId)
        .execute();
    await claim(me, claimOf(item(entryId)));
    await age(24 * 7 - 1);
    expect(await playing(me)).not.toBeNull();
    await age(24 * 7 + 1);
    expect(await playing(me)).toBeNull();
    const viewId = await createView(t.db, me.userId, "https://www.twitch.tv/somebody");
    await linkView(t.db, viewId, await seedStream(t.db, store, { mode: "live" }));
    await claim(me, claimOf({ kind: "stream", viewId }));
    await age(11);
    expect(await playing(me)).not.toBeNull();
    await age(13);
    expect(await playing(me)).toBeNull();
  });

  it("goes with its entry, and with the share that reached it", async () => {
    const [me, owner] = [await user(), await user()];
    const mine = await seedEntry(t.db, me.userId);
    await claim(me, claimOf(item(mine.entryId)));
    await t.db.deleteFrom("library_entries").where("id", "=", mine.entryId).execute();
    expect(await playing(me)).toBeNull();

    const theirs = await seedEntry(t.db, owner.userId, { title: "Shared" });
    const { id: shareId } = await t.db
      .insertInto("shares")
      .values({ owner_id: owner.userId, entry_id: theirs.entryId, mode: "people" })
      .returning("id")
      .executeTakeFirstOrThrow();
    await t.db
      .insertInto("share_people")
      .values({ share_id: shareId, user_id: me.userId })
      .execute();
    await claim(me, claimOf(item(theirs.entryId)));
    expect((await playing(me))?.title).toBe("Shared");
    await t.db.deleteFrom("shares").where("id", "=", shareId).execute();
    expect(await playing(me)).toBeNull();
  });

  it("is forgotten as its video is marked unwatched, which starts it over", async () => {
    const me = await user();
    const [a, b] = [await seedEntry(t.db, me.userId), await seedEntry(t.db, me.userId)];
    await claim(me, claimOf(item(a.entryId), 40));
    const mark = (id: string, watched: boolean) =>
      send(me, "PUT", `/api/library/${id}/watched`, { watched });
    await mark(b.entryId, false);
    await mark(a.entryId, true);
    expect(await playing(me)).not.toBeNull();
    await mark(a.entryId, false);
    expect(await playing(me)).toBeNull();
  });

  it("is neither kept nor offered with the mini player off", async () => {
    const me = await user();
    const { entryId } = await seedEntry(t.db, me.userId);
    await claim(me, claimOf(item(entryId)));
    await send(me, "PATCH", "/api/me/preferences", { miniPlayer: false });
    expect(await playing(me)).toBeNull();
    expect((await send(me, "POST", "/api/me/playing", claimOf(item(entryId)))).status).toBe(409);
    // Turning it back on brings nothing back.
    await send(me, "PATCH", "/api/me/preferences", { miniPlayer: true });
    expect(await playing(me)).toBeNull();
    await claim(me, claimOf(item(entryId)));
  });

  it("tells the person's devices as it starts, pauses and goes, not at every report", async () => {
    const me = await user();
    const { entryId } = await seedEntry(t.db, me.userId);
    const bus = testBus(t);
    await bus.ready;
    const heard: string[] = [];
    bus.on("uroboros_downloads", (m) => heard.push(m));
    const nudge = JSON.stringify({ kind: "nowPlaying", userId: me.userId });
    try {
      let next = nextMessage(bus, "uroboros_downloads");
      const id = await claim(me, claimOf(item(entryId)));
      expect(await next).toBe(nudge);
      await send(me, "PUT", `/api/me/playing/${id}`, { position: 10, duration: 100 });
      next = nextMessage(bus, "uroboros_downloads");
      const paused = { position: 12, duration: 100, paused: true };
      await send(me, "PUT", `/api/me/playing/${id}`, paused);
      expect(await next).toBe(nudge);
      next = nextMessage(bus, "uroboros_downloads");
      await send(me, "DELETE", `/api/me/playing/${id}`);
      expect(await next).toBe(nudge);
      // The report in between said nothing.
      expect(heard).toHaveLength(3);
    } finally {
      await bus.close();
    }
  });

  it("answers 404 for a claim that never was", async () => {
    const me = await user();
    const res = await send(me, "PUT", `/api/me/playing/${randomUUID()}`, {
      position: 1,
      duration: null,
    });
    expect(res.status).toBe(404);
  });
});
