import type { StreamVideoCodec } from "@uroboros/contract";
import { fixture, type Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { liveJobs } from "../../test/jobs.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { RequeueError } from "../jobs/errors.ts";
import { liveStreamKey, pullJobKey } from "../streams/keys.ts";
import { createView } from "../streams/views.ts";
import { streamProbeProcessor } from "./streamProbe.ts";

/** A stream link's probe (docs/streams.md): what it is, and the pull its view watches. */

let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const user = () => signedIn(t.db, { username: `sp${String(++n)}` });
const URL = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";

/** yt-dlp answering with the probe fixture, `overrides` on top. */
async function answering(overrides: Record<string, unknown>): Promise<Scenario> {
  const raw = JSON.parse(await fixture("probe-video.json")) as Record<string, unknown>;
  return { steps: [{ stdout: JSON.stringify({ ...raw, ...overrides }) }] };
}
const LIVE = { live_status: "is_live", format_id: "134+140" };
const ON_DEMAND = { live_status: "not_live", format_id: "134+140" };
/** The formats yt-dlp is asked for when H.264 alone will do. */
const H264_ONLY = "bv*[vcodec~=?'^(avc1|h264)'][dynamic_range=SDR]";

async function probeAs(
  who: SignedIn,
  scenario: Scenario,
  url = URL,
  videoCodecs?: StreamVideoCodec[],
): Promise<string> {
  const viewId = await createView(t.db, who.userId, url);
  const data = videoCodecs === undefined ? { viewId } : { viewId, videoCodecs };
  await streamProbeProcessor(await h.deps(scenario))({ data });
  return viewId;
}

const viewRow = (id: string) =>
  t.db.selectFrom("stream_views").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
const streamRow = (id: string) =>
  t.db.selectFrom("streams").selectAll().where("id", "=", id).executeTakeFirstOrThrow();

describe("a stream link's probe", () => {
  it("links a live stream's view to a new pull, shared by its key, and queues the pull", async () => {
    const viewId = await probeAs(await user(), await answering(LIVE));
    const view = await viewRow(viewId);
    expect(view.state).toBe("linked");
    const stream = await streamRow(view.stream_id ?? "");
    // Keyed by the height it plays (the fixture's 134, 640x360), so everyone at 360p shares it.
    expect(view.quality).toBe("360");
    expect(stream).toMatchObject({
      mode: "live",
      quality: "360",
      stream_key: liveStreamKey("youtube", "aqz-KE-bpKQ", "360"),
      url: URL,
      title: "Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film",
      channel: "Blender",
      state: "queued",
      plan: { hasVideo: true, copyAudio: true, codecs: ["avc1.4D401E", "mp4a.40.2"] },
    });
    // What Save will file the stream as, without the formats' signed URLs.
    expect(stream.info).toMatchObject({ id: "aqz-KE-bpKQ", liveStatus: "is_live" });
    expect(stream.info).not.toHaveProperty("formats");
    // What the Quality menu offers: a live stream's H.264 heights, and the audio alone.
    expect(stream.offers).toMatchObject({ video: [{ height: 360 }, { height: 144 }], audio: true });
    expect(await liveJobs(t.db, "stream")).toContainEqual(
      expect.objectContaining({
        key: pullJobKey(stream.id),
        data: expect.objectContaining({ streamId: stream.id }) as unknown,
      }),
    );
    const argv = await h.lastArgv();
    expect(argv).toEqual(expect.arrayContaining(["--ignore-no-formats-error", "--no-playlist"]));
    // Every stream starts at the best available.
    expect(argv).toContain("--format-sort=res,fps,vcodec,acodec:aac");
    // A view whose browser said nothing (an older page, the API) takes H.264 alone.
    expect(argv).toContain(`${H264_ONLY}+ba[audio_channels<=2]/${H264_ONLY}+ba/b`);
  });

  it("takes AV1 or VP9 on demand for a browser that decodes them, asking yt-dlp for them", async () => {
    // The fixture's pick: AV1 2160p (401) and Opus.
    const viewId = await probeAs(await user(), await answering({}), URL, ["vp9", "av1"]);
    const stream = await streamRow((await viewRow(viewId)).stream_id ?? "");
    expect(stream).toMatchObject({
      mode: "on_demand",
      quality: "2160",
      plan: { codecs: ["av01.0.13M.08", "mp4a.40.2"], height: 2160, copyAudio: false },
      offers: { video: [{ height: 2160 }, { height: 360 }, { height: 144 }] },
    });
    const argv = await h.lastArgv();
    expect(argv[argv.indexOf("--format") + 1]).toContain("[vcodec~=?'^(avc1|h264|av01|vp0?9)']");
  });

  it("asks a live stream again for H.264 when it picked another codec: live pulls are H.264", async () => {
    // Shared by everyone at one quality, whatever their browsers decode, over MPEG-TS.
    const h264 = await answering({ ...LIVE, id: "live-av1" });
    const scenario: Scenario = {
      ...(await answering({ live_status: "is_live", format_id: "401+140", id: "live-av1" })),
      variants: [{ whenArg: `${H264_ONLY}+ba[audio_channels<=2]/${H264_ONLY}+ba/b`, ...h264 }],
    };
    const viewId = await probeAs(await user(), scenario, URL, ["av1"]);
    const stream = await streamRow((await viewRow(viewId)).stream_id ?? "");
    expect(stream).toMatchObject({ mode: "live", plan: { codecs: ["avc1.4D401E", "mp4a.40.2"] } });
  });

  it("starts a video on demand where its person left it, kept inside it, and a live one at live", async () => {
    const start = async (overrides: Record<string, unknown>, from: number) => {
      const viewId = await createView(t.db, (await user()).userId, URL);
      const deps = await h.deps(await answering(overrides));
      await streamProbeProcessor(deps)({ data: { viewId, from } });
      return streamRow((await viewRow(viewId)).stream_id ?? "");
    };
    expect((await start({ ...ON_DEMAND, duration: 600 }, 120)).wanted_from).toBe(120);
    expect((await start({ ...ON_DEMAND, duration: 600 }, 9000)).wanted_from).toBe(599);
    expect((await start({ ...LIVE, id: "from-live" }, 120)).wanted_from).toBe(0);
  });

  it("hands the pull the answer it got, so the pull needn't extract the link again", async () => {
    const raw = JSON.parse(await fixture("probe-video.json")) as {
      formats: { format_id: string }[];
    };
    const merged = raw.formats.filter((f) => f.format_id === "134" || f.format_id === "140");
    const viewId = await probeAs(
      await user(),
      await answering({ ...ON_DEMAND, requested_formats: merged }),
    );
    const streamId = (await viewRow(viewId)).stream_id ?? "";
    const [pull] = (await liveJobs(t.db, "stream")).filter((j) => j.key === pullJobKey(streamId));
    const data = pull?.data as {
      streamId: string;
      replay?: { info: { formats: unknown[] }; until: number };
    };
    expect(data.streamId).toBe(streamId);
    // The formats it picked, then those a quality switch may pick: what the pull loads with
    // --load-info-json, its jumps and switches too.
    const ids = (data.replay?.info.formats as { format_id: string }[]).map((f) => f.format_id);
    expect(ids).toEqual(["140", "134", "139", "251", "160", "401"]);
    expect(data.replay?.until).toBeGreaterThan(0);
  });

  it("shares one live pull among everyone at one height, and not across heights", async () => {
    const url = "https://www.youtube.com/watch?v=shared";
    const scenario = await answering({ ...LIVE, id: "shared" });
    const a = await viewRow(await probeAs(await user(), scenario, url));
    const b = await viewRow(await probeAs(await user(), scenario, url));
    const at144 = await answering({ ...LIVE, id: "shared", format_id: "160+140" });
    const c = await viewRow(await probeAs(await user(), at144, url));
    expect(a.stream_id).toBe(b.stream_id);
    expect(c.stream_id).not.toBe(a.stream_id);
  });

  it("starts a new live pull when the one with its key stopped", async () => {
    const scenario = await answering({ ...LIVE, id: "restarted" });
    const first = await viewRow(await probeAs(await user(), scenario));
    await t.db
      .updateTable("streams")
      .set({ state: "stopped" })
      .where("id", "=", first.stream_id ?? "")
      .execute();
    const second = await viewRow(await probeAs(await user(), scenario));
    expect(second.stream_id).not.toBe(first.stream_id);
  });

  it("gives each person's video on demand a pull of its own", async () => {
    const scenario = await answering({ ...ON_DEMAND, id: "film" });
    const a = await viewRow(await probeAs(await user(), scenario));
    const b = await viewRow(await probeAs(await user(), scenario));
    expect(a.stream_id).not.toBe(b.stream_id);
    expect(await streamRow(a.stream_id ?? "")).toMatchObject({ mode: "on_demand", duration: 635 });
  });

  it("waits for a scheduled stream, probing again within a minute while it is watched", async () => {
    const me = await user();
    const viewId = await createView(t.db, me.userId, URL);
    const scenario = await answering({
      live_status: "is_upcoming",
      formats: [],
      format_id: null,
      timestamp: null,
      release_timestamp: Math.floor(Date.now() / 1000) + 3 * 86_400,
    });
    const run = streamProbeProcessor(await h.deps(scenario))({ data: { viewId } });
    const err = await run.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RequeueError);
    expect((err as RequeueError).delayMs).toBeLessThanOrEqual(60_000);
    const view = await viewRow(viewId);
    expect(view.state).toBe("upcoming");
    expect(view.release_at?.getTime()).toBeGreaterThan(Date.now());
  });

  it("stops probing for a view nobody watches any more", async () => {
    const me = await user();
    const viewId = await createView(t.db, me.userId, URL);
    await t.db
      .updateTable("stream_view_live")
      .set({ alive_until: new Date(0) })
      .where("view_id", "=", viewId)
      .execute();
    await streamProbeProcessor(await h.deps(await answering(LIVE)))({ data: { viewId } });
    expect((await viewRow(viewId)).state).toBe("stopped");
  });

  it("fails a playlist, a video without H.264, and what yt-dlp itself fails", async () => {
    const playlist = await probeAs(await user(), {
      steps: [{ stdout: await fixture("probe-playlist.json") }],
    });
    expect(await viewRow(playlist)).toMatchObject({ state: "failed", error_kind: "not_a_stream" });
    const av1 = await probeAs(await user(), await answering({}));
    expect(await viewRow(av1)).toMatchObject({
      state: "failed",
      error_kind: "unsupported_stream",
      error_message: "This video has no H.264 version at any quality.",
    });
    const private_ = await probeAs(await user(), {
      steps: [
        { stderr: "ERROR: [youtube] x: Private video. Sign in if you've been granted access\n" },
      ],
      exitCode: 1,
    });
    expect(await viewRow(private_)).toMatchObject({ state: "failed", error_kind: "private" });
  });

  it("says so plainly when a channel isn't live right now", async () => {
    const offline = await probeAs(await user(), {
      steps: [{ stderr: "ERROR: [twitch:stream] somebody: The channel is not currently live\n" }],
      exitCode: 1,
    });
    expect(await viewRow(offline)).toMatchObject({
      state: "failed",
      error_kind: "not_a_stream",
      error_message: "This channel isn't live right now.",
    });
  });
});

describe('skipping Twitch\'s ads (docs/streams.md "Twitch ads")', () => {
  const TWITCH = "https://www.twitch.tv/somebody";
  const twitchLive = (id: string) =>
    answering({ ...LIVE, id, extractor: "twitch:stream", webpage_url: TWITCH });
  const DEFAULT_PROXIES = [
    "chromium.api.cdn-perfprod.com:2023",
    "firefox.api.cdn-perfprod.com:2023",
  ];
  const choose = (who: SignedIn, skip: boolean, proxies: string[]) =>
    t.db
      .insertInto("user_preferences")
      .values({ user_id: who.userId, twitch_ads_skip: skip, twitch_ads_proxies: proxies })
      .execute();

  it("links someone who skips them to the ad-free pull, which keeps their proxies", async () => {
    const view = await viewRow(await probeAs(await user(), await twitchLive("adfree"), TWITCH));
    const stream = await streamRow(view.stream_id ?? "");
    expect(stream.stream_key).toBe(liveStreamKey("twitch:stream", "adfree", "360", true));
    expect(stream.stream_key.endsWith("|noads")).toBe(true);
    expect(stream.ad_relay_proxies).toEqual(DEFAULT_PROXIES);
  });

  it("links someone who turned skipping off to the plain pull, apart from the ad-free one", async () => {
    const off = await user();
    await choose(off, false, []);
    const scenario = await twitchLive("apart");
    const plain = await viewRow(await probeAs(off, scenario, TWITCH));
    const free = await viewRow(await probeAs(await user(), scenario, TWITCH));
    const stream = await streamRow(plain.stream_id ?? "");
    expect(stream.stream_key).toBe(liveStreamKey("twitch:stream", "apart", "360"));
    expect(stream.ad_relay_proxies).toBeNull();
    expect(free.stream_id).not.toBe(plain.stream_id);
  });

  it("shares an ad-free pull, which goes on through the proxies of whoever started it", async () => {
    const scenario = await twitchLive("joined");
    const first = await viewRow(await probeAs(await user(), scenario, TWITCH));
    const other = await user();
    await choose(other, true, ["mine.example:8080"]);
    const second = await viewRow(await probeAs(other, scenario, TWITCH));
    expect(second.stream_id).toBe(first.stream_id);
    expect((await streamRow(first.stream_id ?? "")).ad_relay_proxies).toEqual(DEFAULT_PROXIES);
  });

  it("leaves another site's live stream to its one pull, whatever the person chose", async () => {
    const off = await user();
    await choose(off, false, []);
    const scenario = await answering({ ...LIVE, id: "elsewhere" });
    const a = await viewRow(await probeAs(off, scenario));
    const b = await viewRow(await probeAs(await user(), scenario));
    expect(a.stream_id).toBe(b.stream_id);
    expect((await streamRow(a.stream_id ?? "")).ad_relay_proxies).toBeNull();
  });
});
