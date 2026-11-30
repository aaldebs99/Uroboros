import type { StreamQuality, StreamVideoCodec } from "@uroboros/contract";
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
  quality: StreamQuality = "1080",
  url = URL,
  videoCodecs?: StreamVideoCodec[],
): Promise<string> {
  const viewId = await createView(t.db, who.userId, url, quality);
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
    expect(stream).toMatchObject({
      mode: "live",
      quality: "1080",
      stream_key: liveStreamKey("youtube", "aqz-KE-bpKQ", "1080"),
      url: URL,
      title: "Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film",
      channel: "Blender",
      state: "queued",
      plan: { hasVideo: true, copyAudio: true, codecs: ["avc1.4D401E", "mp4a.40.2"] },
    });
    // What Save will file the stream as, without the formats' signed URLs.
    expect(stream.info).toMatchObject({ id: "aqz-KE-bpKQ", liveStatus: "is_live" });
    expect(stream.info).not.toHaveProperty("formats");
    expect(await liveJobs(t.db, "stream")).toContainEqual(
      expect.objectContaining({
        key: pullJobKey(stream.id),
        data: expect.objectContaining({ streamId: stream.id }) as unknown,
      }),
    );
    const argv = await h.lastArgv();
    expect(argv).toEqual(expect.arrayContaining(["--ignore-no-formats-error", "--no-playlist"]));
    expect(argv).toContain("--format-sort=res:1080,fps,vcodec,acodec:aac");
    // A view whose browser said nothing (an older page, the API) takes H.264 alone.
    expect(argv).toContain(`${H264_ONLY}+ba[audio_channels<=2]/${H264_ONLY}+ba/b`);
  });

  it("takes AV1 or VP9 on demand for a browser that decodes them, asking yt-dlp for them", async () => {
    // The fixture's pick: AV1 2160p (401) and Opus.
    const viewId = await probeAs(await user(), await answering({}), "best", URL, ["vp9", "av1"]);
    const stream = await streamRow((await viewRow(viewId)).stream_id ?? "");
    expect(stream).toMatchObject({
      mode: "on_demand",
      plan: { codecs: ["av01.0.13M.08", "mp4a.40.2"], height: 2160, copyAudio: false },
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
    const viewId = await probeAs(await user(), scenario, "1080", URL, ["av1"]);
    const stream = await streamRow((await viewRow(viewId)).stream_id ?? "");
    expect(stream).toMatchObject({ mode: "live", plan: { codecs: ["avc1.4D401E", "mp4a.40.2"] } });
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
    // The formats it picked alone: what the pull loads with --load-info-json.
    expect(data.replay?.info.formats).toEqual(merged);
    expect(data.replay?.until).toBeGreaterThan(0);
  });

  it("shares one live pull among everyone at one quality, and not across qualities", async () => {
    const url = "https://www.youtube.com/watch?v=shared";
    const scenario = await answering({ ...LIVE, id: "shared" });
    const a = await viewRow(await probeAs(await user(), scenario, "720", url));
    const b = await viewRow(await probeAs(await user(), scenario, "720", url));
    const c = await viewRow(await probeAs(await user(), scenario, "480", url));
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
    const viewId = await createView(t.db, me.userId, URL, "1080");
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
    const viewId = await createView(t.db, me.userId, URL, "1080");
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
    const av1 = await probeAs(await user(), await answering({}), "720");
    expect(await viewRow(av1)).toMatchObject({
      state: "failed",
      error_kind: "unsupported_stream",
      error_message: "This video has no H.264 version at 720p.",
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
