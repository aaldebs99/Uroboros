import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { StreamView } from "@uroboros/contract";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { liveJobs } from "../../test/jobs.ts";
import { linkView, seedStream, type SeedPart } from "../../test/streams.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { DEFAULT_LAYOUT } from "../storage/config.ts";
import { createStore, type MediaStore } from "../storage/index.ts";
import { liveStreamKey, pullJobKey } from "./keys.ts";
import type { Offers, OfferVariant } from "./offers.ts";
import type { StreamPlan } from "./plan.ts";
import { viewersOf } from "./views.ts";

/** Switching a stream's quality while it plays (docs/streams.md "Switching quality"). */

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
    root: await mkdtemp(join(tmpdir(), "uroboros-switch-")),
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
const user = () => signedIn(t.db, { username: `sw${String(++n)}` });
const send = (s: SignedIn, method: string, path: string, json?: unknown) =>
  app(s).request(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });
const switchTo = (s: SignedIn, viewId: string, body: unknown) =>
  send(s, "POST", `/api/streams/${viewId}/quality`, body);
const viewOf = async (s: SignedIn, viewId: string) =>
  StreamView.parse(await (await send(s, "GET", `/api/streams/${viewId}`)).json());

const parts = (count: number): SeedPart[] =>
  Array.from({ length: count }, (_, i) => ({ n: i, period: 0, startS: i * 6, durationS: 6 }));

const variant = (
  codec: OfferVariant["codec"],
  codecString: string,
  height: number,
  extra: Partial<OfferVariant> = {},
): OfferVariant => ({
  codec,
  codecString,
  width: Math.round((height * 16) / 9),
  height,
  fps: 30,
  tbr: height * 3,
  audio: null,
  ...extra,
});

/** A YouTube video's: H.264 and AV1 at 1080p, H.264 at 720p, and audio alone. */
const YOUTUBE: Offers = {
  video: [
    {
      height: 1080,
      variants: [variant("h264", "avc1.640028", 1080), variant("av1", "av01.0.08M.08", 1080)],
    },
    { height: 720, variants: [variant("h264", "avc1.4d401f", 720)] },
  ],
  audio: true,
};

/** A Twitch channel's: each height H.264 with its own AAC. */
const twitchAt = (height: number) =>
  variant("h264", "avc1.4D401F", height, {
    fps: 60,
    audio: { copy: true, codec: "mp4a.40.2" },
  });
const TWITCH: Offers = {
  video: [1080, 720, 480].map((height) => ({ height, variants: [twitchAt(height)] })),
  audio: true,
};

const AT_1080: StreamPlan = {
  hasVideo: true,
  copyAudio: true,
  codecs: ["avc1.640028", "mp4a.40.2"],
  width: 1920,
  height: 1080,
  bandwidth: 4_500_000,
};

/** A view of `s`'s linked to a stream seeded with `o`, at 1080p unless it says. */
async function watching(s: SignedIn, o: Parameters<typeof seedStream>[2]) {
  const res = await send(s, "POST", "/api/streams", { url: "https://www.twitch.tv/somebody" });
  const view = StreamView.parse(await res.json());
  const streamId = await seedStream(t.db, store, { quality: "1080", plan: AT_1080, ...o });
  await linkView(t.db, view.id, streamId);
  return { viewId: view.id, streamId };
}

const streamRow = (id: string) =>
  t.db.selectFrom("streams").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
const viewRow = (id: string) =>
  t.db.selectFrom("stream_views").selectAll().where("id", "=", id).executeTakeFirstOrThrow();

describe("a video on demand's switch", () => {
  const onDemand = { mode: "on_demand" as const, offers: YOUTUBE, parts: parts(2) };

  it("says what the source offers, tallest first, and the pull it watches", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, onDemand);
    const view = await viewOf(me, viewId);
    expect(view).toMatchObject({
      quality: "1080",
      streamId,
      offers: {
        video: [
          { height: 1080, fps: 30, codecs: ["h264", "av1"] },
          { height: 720, fps: 30, codecs: ["h264"] },
        ],
        audio: true,
      },
      switching: null,
      switchError: null,
    });
  });

  it("goes on where it plays at the new quality, starting its pull again if it had ended", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, { ...onDemand, state: "ended" });
    const res = await switchTo(me, viewId, { quality: "720", at: 300 });
    expect(res.status).toBe(202);
    expect(StreamView.parse(await res.json()).quality).toBe("720");
    expect(await streamRow(streamId)).toMatchObject({
      quality: "720",
      wanted_from: 300,
      state: "queued",
      plan: { codecs: ["avc1.4d401f", "mp4a.40.2"], height: 720, copyAudio: true },
    });
    expect((await viewRow(viewId)).quality).toBe("720");
    expect(await liveJobs(t.db, "stream")).toContainEqual(
      expect.objectContaining({ key: pullJobKey(streamId), data: { streamId } }),
    );
  });

  it("takes AV1 at a height where the browser says it decodes it", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, { ...onDemand, quality: "720" });
    await switchTo(me, viewId, { quality: "1080", videoCodecs: ["av1"], at: 10 });
    expect((await streamRow(streamId)).plan).toMatchObject({
      codecs: ["av01.0.08M.08", "mp4a.40.2"],
    });
  });

  it("switches to the audio alone", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, onDemand);
    expect((await switchTo(me, viewId, { quality: "audio", at: 10 })).status).toBe(202);
    expect(await streamRow(streamId)).toMatchObject({
      quality: "audio",
      plan: { hasVideo: false, codecs: ["mp4a.40.2"] },
    });
  });

  it("refuses a height the source doesn't offer (409), changing nothing", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, onDemand);
    const res = await switchTo(me, viewId, { quality: "480", at: 10 });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { message: string }).message).toBe(
      "This stream has no 480p version.",
    );
    expect(await streamRow(streamId)).toMatchObject({ quality: "1080", wanted_from: 0 });
  });

  it("needs where it plays (400)", async () => {
    const me = await user();
    const { viewId } = await watching(me, onDemand);
    expect((await switchTo(me, viewId, { quality: "720" })).status).toBe(400);
  });

  it("answers only its owner (404 for anyone else)", async () => {
    const { viewId } = await watching(await user(), onDemand);
    expect((await switchTo(await user(), viewId, { quality: "720", at: 1 })).status).toBe(404);
  });
});

describe("a live stream's switch", () => {
  /** A running live stream at `quality` of the source video `videoId`, with parts unless none. */
  async function live(videoId: string, quality: string, o: { parts?: SeedPart[] } = {}) {
    const id = await seedStream(t.db, store, {
      mode: "live",
      quality,
      key: liveStreamKey("generic", videoId, quality),
      offers: TWITCH,
      parts: o.parts ?? parts(2),
      plan: { ...AT_1080, height: Number(quality) },
    });
    await t.db.updateTable("streams").set({ video_id: videoId }).where("id", "=", id).execute();
    return id;
  }
  async function watchingLive(s: SignedIn, videoId: string) {
    const res = await send(s, "POST", "/api/streams", { url: "https://www.twitch.tv/somebody" });
    const view = StreamView.parse(await res.json());
    const streamId = await live(videoId, "1080");
    await linkView(t.db, view.id, streamId);
    return { viewId: view.id, streamId };
  }

  it("moves the viewer at once to the pull someone watches at that height", async () => {
    const me = await user();
    const { viewId } = await watchingLive(me, "shared");
    const other = await live("shared", "480");
    const res = await switchTo(me, viewId, { quality: "480" });
    expect(res.status).toBe(202);
    expect(StreamView.parse(await res.json())).toMatchObject({
      streamId: other,
      quality: "480",
      switching: null,
    });
  });

  it("starts a pull at a height nobody watches, the old one playing until it has a part", async () => {
    const me = await user();
    const { viewId, streamId } = await watchingLive(me, "cold");
    const res = await switchTo(me, viewId, { quality: "720" });
    expect(res.status).toBe(202);
    const view = StreamView.parse(await res.json());
    expect(view).toMatchObject({ streamId, quality: "1080", switching: "720" });
    const next = (await viewRow(viewId)).next_stream_id ?? "";
    expect(await streamRow(next)).toMatchObject({
      mode: "live",
      quality: "720",
      stream_key: liveStreamKey("generic", "cold", "720"),
      state: "queued",
      plan: { codecs: ["avc1.4D401F", "mp4a.40.2"], height: 720, copyAudio: true },
      offers: TWITCH,
    });
    expect(await liveJobs(t.db, "stream")).toContainEqual(
      expect.objectContaining({ key: pullJobKey(next), data: { streamId: next } }),
    );
    // Both pulls count it as watched: neither stops for want of viewers meanwhile.
    expect(await viewersOf(t.db, next)).toBe(1);
    expect(await viewersOf(t.db, streamId)).toBe(1);

    await t.db.updateTable("streams").set({ state: "running" }).where("id", "=", next).execute();
    await t.db
      .insertInto("stream_segments")
      .values({ stream_id: next, n: 0, period: 0, start_s: 0, duration_s: 6, size_bytes: 1 })
      .execute();
    expect(await viewOf(me, viewId)).toMatchObject({
      streamId: next,
      quality: "720",
      switching: null,
    });
    expect(await viewersOf(t.db, streamId)).toBe(0);
  });

  it("keeps an ad-free Twitch pull ad-free at the new height, through the same proxies", async () => {
    const me = await user();
    const { viewId, streamId } = await watchingLive(me, "adfree");
    await t.db
      .updateTable("streams")
      .set({
        stream_key: liveStreamKey("generic", "adfree", "1080", true),
        ad_relay_proxies: ["mine.example:8080"],
      })
      .where("id", "=", streamId)
      .execute();
    expect((await switchTo(me, viewId, { quality: "720" })).status).toBe(202);
    const next = (await viewRow(viewId)).next_stream_id ?? "";
    expect(await streamRow(next)).toMatchObject({
      stream_key: liveStreamKey("generic", "adfree", "720", true),
      ad_relay_proxies: ["mine.example:8080"],
    });
  });

  it("says why a switch failed, playing on what it had", async () => {
    const me = await user();
    const { viewId, streamId } = await watchingLive(me, "failing");
    await switchTo(me, viewId, { quality: "480" });
    const next = (await viewRow(viewId)).next_stream_id ?? "";
    await t.db
      .updateTable("streams")
      .set({ state: "failed", error_message: "yt-dlp found no such format" })
      .where("id", "=", next)
      .execute();
    expect(await viewOf(me, viewId)).toMatchObject({
      streamId,
      switching: null,
      switchError: "yt-dlp found no such format",
    });
  });

  it("drops a switch still waiting when switched back to what it plays", async () => {
    const me = await user();
    const { viewId, streamId } = await watchingLive(me, "back");
    await switchTo(me, viewId, { quality: "480" });
    const res = await switchTo(me, viewId, { quality: "1080" });
    expect(StreamView.parse(await res.json())).toMatchObject({ streamId, switching: null });
  });

  it("refuses a broadcast that ended (409)", async () => {
    const me = await user();
    const { viewId, streamId } = await watchingLive(me, "over");
    await t.db.updateTable("streams").set({ state: "ended" }).where("id", "=", streamId).execute();
    expect((await switchTo(me, viewId, { quality: "480" })).status).toBe(409);
  });
});
