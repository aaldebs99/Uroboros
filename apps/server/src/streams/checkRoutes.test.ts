import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { StreamCheck, StreamView } from "@uroboros/contract";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { liveJobs } from "../../test/jobs.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { DEFAULT_LAYOUT } from "../storage/config.ts";
import { createStore, type MediaStore } from "../storage/index.ts";
import { type CheckFound, recordCheck } from "./checks.ts";
import { liveStreamKey, pullJobKey } from "./keys.ts";
import type { PendingStream } from "./link.ts";

/** Checking a link before watching it (docs/streams.md#checking-a-link). */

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
    root: await mkdtemp(join(tmpdir(), "uroboros-checks-")),
    layout: DEFAULT_LAYOUT,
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
const user = () => signedIn(t.db, { username: `ck${String(++n)}` });
const send = (s: SignedIn, method: string, path: string, json?: unknown) =>
  app(s).request(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });

async function check(s: SignedIn, url = "https://www.twitch.tv/somebody"): Promise<StreamCheck> {
  const res = await send(s, "POST", "/api/stream-checks", { url });
  expect(res.status).toBe(201);
  return StreamCheck.parse(await res.json());
}

const CHANNEL = {
  key: "twitch:somebody",
  aliases: [],
  site: "twitch",
  name: "Somebody",
  liveUrl: "https://www.twitch.tv/somebody",
};
const pending = (videoId: string): PendingStream => ({
  mode: "live",
  quality: "720",
  url: "https://www.twitch.tv/somebody",
  extractor: "twitch:stream",
  videoId,
  title: "Somebody's stream",
  channel: "Somebody",
  thumbnailUrl: null,
  duration: null,
  info: { id: videoId },
  offers: { video: [], audio: false },
  plan: {
    hasVideo: true,
    copyAudio: true,
    codecs: ["avc1.4D401F", "mp4a.40.2"],
    width: 1280,
    height: 720,
    bandwidth: 3_500_000,
  },
});

/** A check of `s`'s, its probe's finding recorded as `found` says. */
async function found(s: SignedIn, f: CheckFound): Promise<StreamCheck> {
  const c = await check(s);
  await recordCheck(t.db, c.id, f);
  return c;
}

describe("a link's check", () => {
  it("is made checking, its probe queued, and asked about until it says", async () => {
    const me = await user();
    const c = await check(me);
    expect(c).toMatchObject({ outcome: null, channel: null, error: null });
    expect(c).not.toHaveProperty("quality");
    expect(await liveJobs(t.db, "probe")).toContainEqual(
      expect.objectContaining({ name: "stream-check", key: `stream-check|${c.id}` }),
    );
    await recordCheck(t.db, c.id, { outcome: "offline", channel: CHANNEL });
    const res = await send(me, "GET", `/api/stream-checks/${c.id}`);
    expect(StreamCheck.parse(await res.json())).toMatchObject({
      outcome: "offline",
      channel: { name: "Somebody", site: "twitch", savedId: null },
    });
  });

  it("is the caller's alone", async () => {
    const c = await check(await user());
    expect((await send(await user(), "GET", `/api/stream-checks/${c.id}`)).status).toBe(404);
    expect((await send(await user(), "POST", `/api/stream-checks/${c.id}/watch`)).status).toBe(404);
  });

  it("says which saved channel of the caller's it already is, by any key", async () => {
    const me = await user();
    const { id: savedId } = await t.db
      .insertInto("stream_channels")
      .values({
        user_id: me.userId,
        channel_key: "youtube:UCoMdktPbSTixAyNGwb-UYkQ",
        aliases: ["youtube:@skynews"],
        site: "youtube",
        name: "Sky News",
        live_url: "https://www.youtube.com/channel/UCoMdktPbSTixAyNGwb-UYkQ/live",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const c = await found(me, {
      outcome: "offline",
      channel: { ...CHANNEL, key: "youtube:@skynews", site: "youtube", name: "@SkyNews" },
    });
    const res = await send(me, "GET", `/api/stream-checks/${c.id}`);
    expect(StreamCheck.parse(await res.json()).channel?.savedId).toBe(savedId);
  });
});

describe("watching a checked link", () => {
  it("links the view to the pull the check found and starts it with yt-dlp's answer", async () => {
    const me = await user();
    const replay = { info: { formats: [] }, until: Date.now() + 600_000 };
    const c = await found(me, {
      outcome: "live",
      channel: CHANNEL,
      pending: pending("v1"),
      replay,
    });
    const res = await send(me, "POST", `/api/stream-checks/${c.id}/watch`);
    expect(res.status).toBe(201);
    const view = StreamView.parse(await res.json());
    expect(view).toMatchObject({ state: "queued", mode: "live", title: "Somebody's stream" });
    // A Twitch live stream, and its person skips Twitch's ads (the default): the ad-free pull.
    const stream = await t.db
      .selectFrom("streams")
      .select(["id", "stream_key", "ad_relay_proxies"])
      .where("stream_key", "=", liveStreamKey("twitch:stream", "v1", "720", true))
      .executeTakeFirstOrThrow();
    expect(stream.ad_relay_proxies).toEqual([
      "chromium.api.cdn-perfprod.com:2023",
      "firefox.api.cdn-perfprod.com:2023",
    ]);
    const [pull] = (await liveJobs(t.db, "stream")).filter((j) => j.key === pullJobKey(stream.id));
    expect(pull?.data).toEqual({ streamId: stream.id, replay });
  });

  it("waits for a scheduled stream as any view does", async () => {
    const me = await user();
    const c = await found(me, { outcome: "upcoming", channel: CHANNEL });
    const res = await send(me, "POST", `/api/stream-checks/${c.id}/watch`);
    expect(res.status).toBe(201);
    expect(StreamView.parse(await res.json()).state).toBe("probing");
  });

  it("refuses a link with nothing to watch", async () => {
    const me = await user();
    const c = await found(me, { outcome: "offline", channel: CHANNEL });
    expect((await send(me, "POST", `/api/stream-checks/${c.id}/watch`)).status).toBe(409);
  });

  it("counts toward the streams the caller may watch at once", async () => {
    const me = await user();
    for (let i = 0; i < 3; i++) {
      expect(
        (await send(me, "POST", "/api/streams", { url: "https://www.twitch.tv/x" })).status,
      ).toBe(201);
    }
    const c = await found(me, { outcome: "live", channel: CHANNEL, pending: pending("v2") });
    expect((await send(me, "POST", `/api/stream-checks/${c.id}/watch`)).status).toBe(429);
  });
});
