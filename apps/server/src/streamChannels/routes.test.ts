import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { StreamChannel, StreamCheck, StreamView } from "@uroboros/contract";
import { pino } from "pino";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { liveJobs } from "../../test/jobs.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { createStore, type MediaStore } from "../storage/index.ts";
import { type CheckFound, recordCheck } from "../streams/checks.ts";
import type { PendingStream } from "../streams/link.ts";
import { liveCheckKey } from "./due.ts";

/** A person's saved stream channels (docs/streams.md#channels). */

const logger = pino({ level: "silent" });
let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let store: MediaStore;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
  store = createStore({
    kind: "filesystem",
    root: await mkdtemp(join(tmpdir(), "uroboros-channels-")),
  });
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const app = (s: SignedIn): OpenAPIHono =>
  asUser(
    createApp({ db: t.db, version: "t", logger, store, downloads: h.ctx }, { webDist: null }),
    s,
  );
const user = () => signedIn(t.db, { username: `ch${String(++n)}` });
const send = (s: SignedIn, method: string, path: string, json?: unknown) =>
  app(s).request(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });

const somebody = (login: string) => ({
  key: `twitch:${login}`,
  aliases: [],
  site: "twitch",
  name: login,
  liveUrl: `https://www.twitch.tv/${login}`,
});
const pending = (videoId: string) =>
  ({ mode: "live", quality: "720", videoId }) as unknown as PendingStream;

/** A check of `s`'s, as its probe found `f`. */
async function checked(s: SignedIn, f: CheckFound): Promise<string> {
  const res = await send(s, "POST", "/api/stream-checks", { url: "https://www.twitch.tv/x" });
  const { id } = StreamCheck.parse(await res.json());
  await recordCheck(t.db, id, f);
  return id;
}

async function saved(s: SignedIn, login: string, f: Partial<CheckFound> = {}) {
  const checkId = await checked(s, { outcome: "offline", channel: somebody(login), ...f });
  const res = await send(s, "POST", "/api/stream-channels", { checkId, name: `My ${login}` });
  expect(res.status).toBe(201);
  return StreamChannel.parse(await res.json());
}

const rowOf = (id: string) =>
  t.db.selectFrom("stream_channels").selectAll().where("id", "=", id).executeTakeFirstOrThrow();

describe("saving a channel", () => {
  it("saves a live check's channel, its person told of that broadcast already", async () => {
    const me = await user();
    const ch = await saved(me, "live1", {
      outcome: "live",
      title: "Live now",
      pending: pending("b1"),
    });
    expect(ch).toMatchObject({
      name: "My live1",
      site: "twitch",
      liveUrl: "https://www.twitch.tv/live1",
      checkMinutes: 5,
      notify: true,
      live: { state: "live", title: "Live now" },
    });
    const row = await rowOf(ch.id);
    expect(row).toMatchObject({ live_video_id: "b1", notified_video_id: "b1" });
    // Its first check comes within its first interval, and one comes at once for its thumbnail.
    expect(row.next_check_at?.getTime()).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
    expect((await liveJobs(t.db, "live")).map((j) => j.key)).toContain(liveCheckKey(ch.id));
  });

  it("saves it once, finds no channel to save in a playlist, and only from the caller's checks", async () => {
    const me = await user();
    await saved(me, "once");
    const again = await checked(me, { outcome: "live", channel: somebody("once") });
    expect(
      StreamCheck.parse(await (await send(me, "GET", `/api/stream-checks/${again}`)).json()).channel
        ?.savedId,
    ).not.toBeNull();
    const twice = await send(me, "POST", "/api/stream-channels", { checkId: again, name: "x" });
    expect(twice.status).toBe(409);
    const none = await checked(me, { outcome: "not_a_stream" });
    expect(
      (await send(me, "POST", "/api/stream-channels", { checkId: none, name: "x" })).status,
    ).toBe(409);
    const theirs = await checked(await user(), { outcome: "offline", channel: somebody("theirs") });
    expect(
      (await send(me, "POST", "/api/stream-channels", { checkId: theirs, name: "x" })).status,
    ).toBe(404);
  });
});

describe("a person's channels", () => {
  it("lists the caller's alone, those live first", async () => {
    const me = await user();
    await saved(me, "aaa");
    await saved(me, "zzz", { outcome: "live", pending: pending("z") });
    await saved(await user(), "other");
    const list = z
      .array(StreamChannel)
      .parse(await (await send(me, "GET", "/api/stream-channels")).json());
    expect(list.map((c) => c.name)).toEqual(["My zzz", "My aaa"]);
  });

  it("says whether the caller's download of each one's broadcast is under way", async () => {
    const me = await user();
    const recorded = await saved(me, "recorded", { outcome: "live", pending: pending("r") });
    await saved(me, "quiet", { outcome: "live", pending: pending("q") });
    expect(recorded.vod).toBeNull();
    // Download VOD, from the stream's page or a channel's ⋮, pastes the channel's live link.
    expect((await send(me, "POST", "/api/downloads", { url: recorded.liveUrl })).status).toBe(202);
    // Someone else's download of it is theirs.
    const other = await user();
    expect(
      (await send(other, "POST", "/api/downloads", { url: "https://www.twitch.tv/quiet" })).status,
    ).toBe(202);
    const list = z
      .array(StreamChannel)
      .parse(await (await send(me, "GET", "/api/stream-channels")).json());
    expect(Object.fromEntries(list.map((c) => [c.name, c.vod]))).toEqual({
      "My recorded": "downloading",
      "My quiet": null,
    });
    const edited = await send(me, "PATCH", `/api/stream-channels/${recorded.id}`, {
      notify: false,
    });
    expect(StreamChannel.parse(await edited.json()).vod).toBe("downloading");
  });

  it("changes a channel's name, rate and notifications; Off checks it never", async () => {
    const me = await user();
    const ch = await saved(me, "edited");
    const res = await send(me, "PATCH", `/api/stream-channels/${ch.id}`, {
      name: "Renamed",
      checkMinutes: null,
      notify: false,
    });
    expect(StreamChannel.parse(await res.json())).toMatchObject({
      name: "Renamed",
      checkMinutes: null,
      notify: false,
    });
    expect((await rowOf(ch.id)).next_check_at).toBeNull();
    expect(
      (await send(await user(), "PATCH", `/api/stream-channels/${ch.id}`, { name: "x" })).status,
    ).toBe(404);
  });

  it("shows a channel in the Library while it's live unless its person turns that off", async () => {
    const me = await user();
    const ch = await saved(me, "shelved");
    expect(ch.showInLibrary).toBe(true);
    const edit = (showInLibrary: boolean) =>
      send(me, "PATCH", `/api/stream-channels/${ch.id}`, { showInLibrary });
    expect(StreamChannel.parse(await (await edit(false)).json())).toMatchObject({
      name: "My shelved",
      showInLibrary: false,
    });
    expect(StreamChannel.parse(await (await edit(true)).json()).showInLibrary).toBe(true);
    const theirs = await send(await user(), "PATCH", `/api/stream-channels/${ch.id}`, {
      showInLibrary: false,
    });
    expect(theirs.status).toBe(404);
    expect((await rowOf(ch.id)).show_in_library).toBe(true);
  });

  it("checks one now, and removes one with its waiting check", async () => {
    const me = await user();
    const ch = await saved(me, "checked");
    expect((await send(me, "POST", `/api/stream-channels/${ch.id}/check`)).status).toBe(202);
    expect((await liveJobs(t.db, "live")).map((j) => j.key)).toContain(liveCheckKey(ch.id));
    expect((await send(await user(), "DELETE", `/api/stream-channels/${ch.id}`)).status).toBe(404);
    expect((await send(me, "DELETE", `/api/stream-channels/${ch.id}`)).status).toBe(204);
    expect((await liveJobs(t.db, "live")).map((j) => j.key)).not.toContain(liveCheckKey(ch.id));
  });

  it("serves the caller's copy of a channel's live thumbnail, at an address of its own", async () => {
    const me = await user();
    const ch = await saved(me, "pictured", { outcome: "live", pending: pending("p") });
    expect(ch.live.thumbnailUrl).toBeNull();
    const path = `/api/stream-channels/${ch.id}/thumbnail`;
    expect((await send(me, "GET", path)).status).toBe(404);
    const key = `.stream-channels/${ch.id}/live.jpg`;
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    await store.putBytes(key, jpeg, "image/jpeg");
    const at = new Date("2026-11-30T18:00:00.000Z");
    await t.db
      .updateTable("stream_channels")
      .set({ live_thumbnail_key: key, live_thumbnail_at: at })
      .where("id", "=", ch.id)
      .execute();
    const list = z
      .array(StreamChannel)
      .parse(await (await send(me, "GET", "/api/stream-channels")).json());
    expect(list[0]?.live.thumbnailUrl).toBe(`${path}?v=${String(at.getTime())}`);
    const res = await send(me, "GET", path);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(jpeg);
    expect((await send(await user(), "GET", path)).status).toBe(404);
  });

  it("checks the caller's never-checked channels as they look, and as they watch one", async () => {
    const me = await user();
    const ch = await saved(me, "looked");
    const quiet = await send(me, "PATCH", `/api/stream-channels/${ch.id}`, { checkMinutes: null });
    expect(quiet.status).toBe(200);
    await t.db
      .updateTable("stream_channels")
      .set({ last_checked_at: new Date(Date.now() - 10 * 60_000) })
      .where("id", "=", ch.id)
      .execute();
    expect((await send(me, "POST", "/api/stream-channels/refresh")).status).toBe(202);
    expect((await liveJobs(t.db, "live")).map((j) => j.key)).toContain(liveCheckKey(ch.id));
    await t.db.deleteFrom("jobs").where("key", "=", liveCheckKey(ch.id)).execute();
    expect((await send(me, "POST", `/api/stream-channels/${ch.id}/watch`, {})).status).toBe(201);
    expect((await liveJobs(t.db, "live")).map((j) => j.key)).toContain(liveCheckKey(ch.id));
  });

  it("watches one at its live link, at the best available", async () => {
    const me = await user();
    const ch = await saved(me, "watched");
    const res = await send(me, "POST", `/api/stream-channels/${ch.id}/watch`, {});
    expect(res.status).toBe(201);
    expect(StreamView.parse(await res.json())).toMatchObject({
      state: "probing",
      url: "https://www.twitch.tv/watched",
      quality: "best",
    });
  });
});
