import { parseInfo, type ProbeResult } from "@uroboros/ytdlp";
import { fixture } from "@uroboros/ytdlp/testing";
import { describe, expect, it } from "vitest";
import { allowedCodecs, planStream, videoCodecOf } from "./plan.ts";

/** What a stream's probe decides (docs/streams.md). */

/** A browser that decodes H.264 alone, as every one does. */
const H264 = ["h264"] as const;
const ALL = ["h264", "av1", "vp9"] as const;

async function video(overrides: Record<string, unknown>): Promise<ProbeResult> {
  const raw = JSON.parse(await fixture("probe-video.json")) as Record<string, unknown>;
  return parseInfo({ ...raw, ...overrides });
}

describe("planStream", () => {
  it("streams an H.264 and AAC choice on demand, copying both", async () => {
    expect(planStream(await video({ format_id: "134+140" }), "1080", H264)).toEqual({
      kind: "stream",
      mode: "on_demand",
      plan: {
        hasVideo: true,
        copyAudio: true,
        codecs: ["avc1.4D401E", "mp4a.40.2"],
        width: 640,
        height: 360,
        bandwidth: 360115,
      },
    });
  });

  it("follows a live stream at its live edge", async () => {
    const outcome = planStream(
      await video({ format_id: "134+140", live_status: "is_live" }),
      "720",
      H264,
    );
    expect(outcome).toMatchObject({ kind: "stream", mode: "live" });
  });

  it("encodes audio that isn't AAC, naming the AAC it becomes", async () => {
    const outcome = planStream(await video({ format_id: "134+251" }), "1080", H264);
    expect(outcome).toMatchObject({
      kind: "stream",
      plan: { copyAudio: false, codecs: ["avc1.4D401E", "mp4a.40.2"] },
    });
  });

  it("refuses video in a codec the browser doesn't decode, saying at which quality", async () => {
    expect(planStream(await video({}), "720", H264)).toEqual({
      kind: "unsupported",
      message: "This video has no H.264 version at 720p.",
    });
  });

  it("refuses video with no H.264 at all for the best quality of an H.264-only browser", async () => {
    expect(planStream(await video({}), "best", H264)).toEqual({
      kind: "unsupported",
      message: "This video has no H.264 version at any quality.",
    });
  });

  it("streams AV1 for a browser that decodes it, its Opus encoded to AAC", async () => {
    // The fixture's pick: 401 (AV1 2160p) + 251 (Opus).
    expect(planStream(await video({}), "best", ALL)).toMatchObject({
      kind: "stream",
      mode: "on_demand",
      plan: { copyAudio: false, codecs: ["av01.0.13M.08", "mp4a.40.2"], height: 2160 },
    });
  });

  it("names only the codecs the browser decodes when there is none of them", async () => {
    expect(planStream(await video({}), "720", ["h264", "vp9"])).toEqual({
      kind: "unsupported",
      message: "This video has no H.264 or VP9 version at 720p.",
    });
    const vp8 = await video({
      format_id: "x",
      formats: [{ format_id: "x", vcodec: "vp8", acodec: "vorbis", height: 360, width: 640 }],
    });
    expect(planStream(vp8, "best", ALL)).toEqual({
      kind: "unsupported",
      message: "This video has no H.264, AV1 or VP9 version at any quality.",
    });
  });

  it("names YouTube's plain vp9 by its height's level, should ffprobe never name it", async () => {
    // hls.js refuses a playlist whose CODECS says "vp9": the pull's ffprobe names it exactly.
    const raw = await video({
      format_id: "315+140",
      formats: [
        { format_id: "315", vcodec: "vp9", acodec: "none", height: 2160, width: 3840, tbr: 24041 },
        { format_id: "140", vcodec: "none", acodec: "mp4a.40.2", tbr: 129 },
      ],
    });
    expect(planStream(raw, "best", ALL)).toMatchObject({
      kind: "stream",
      plan: { copyAudio: true, codecs: ["vp09.00.51.08", "mp4a.40.2"], height: 2160 },
    });
  });

  it("takes the audio alone for an audio stream", async () => {
    expect(planStream(await video({ format_id: "140" }), "audio", H264)).toMatchObject({
      kind: "stream",
      plan: { hasVideo: false, copyAudio: true, codecs: ["mp4a.40.2"], bandwidth: 129481 },
    });
  });

  it("waits for a scheduled stream, which has no formats yet", async () => {
    const upcoming = await video({
      live_status: "is_upcoming",
      formats: [],
      format_id: null,
      timestamp: null,
      release_timestamp: 1795965900,
    });
    expect(planStream(upcoming, "1080", H264)).toEqual({
      kind: "upcoming",
      releaseAt: new Date(1795965900_000),
    });
  });

  it("counts an audio-only format of unknown codec as audio, encoded to AAC to be safe", async () => {
    const raw = await video({
      format_id: "232+234",
      formats: [
        {
          format_id: "232",
          vcodec: "avc1.4D401F",
          acodec: "none",
          height: 720,
          width: 1280,
          tbr: 2448,
        },
        { format_id: "234", vcodec: "none", acodec: null },
      ],
    });
    expect(planStream(raw, "720", H264)).toMatchObject({
      kind: "stream",
      plan: { copyAudio: false, codecs: ["avc1.4D401F", "mp4a.40.2"] },
    });
  });

  it("refuses a video yt-dlp found nothing to stream in", async () => {
    expect(planStream(await video({ formats: [], format_id: null }), "1080", H264)).toEqual({
      kind: "unsupported",
      message: "yt-dlp found nothing to stream in this video.",
    });
  });

  it("refuses a playlist or a channel that isn't live", async () => {
    const playlist = parseInfo(JSON.parse(await fixture("probe-playlist.json")));
    expect(planStream(playlist, "1080", H264)).toEqual({ kind: "not_a_stream" });
  });

  it("names a plain h264 codec as H.264 High, and guesses a bandwidth nobody gave", async () => {
    const raw = await video({
      format_id: "x",
      formats: [{ format_id: "x", vcodec: "h264", acodec: "aac", height: 720, width: 1280 }],
    });
    expect(planStream(raw, "720", H264)).toMatchObject({
      kind: "stream",
      plan: {
        codecs: ["avc1.640028", "mp4a.40.2"],
        copyAudio: true,
        width: 1280,
        height: 720,
        bandwidth: 3_500_000,
      },
    });
  });
});

describe("videoCodecOf", () => {
  it("names a plan's video codec from its codec strings, as the probe or ffprobe wrote them", () => {
    expect(videoCodecOf(["av01.0.13M.08.0.110.01.01.01.0", "mp4a.40.2"])).toBe("av1");
    expect(videoCodecOf(["vp09.00.51.08", "mp4a.40.2"])).toBe("vp9");
    expect(videoCodecOf(["vp9"])).toBe("vp9");
    expect(videoCodecOf(["avc1.4d0028", "mp4a.40.2"])).toBe("h264");
    expect(videoCodecOf(["avc3.640028"])).toBe("h264");
    expect(videoCodecOf(["mp4a.40.2"])).toBeNull();
    expect(videoCodecOf([])).toBeNull();
  });
});

describe("allowedCodecs", () => {
  it("takes H.264 always, then what the browser said, once each", () => {
    expect(allowedCodecs([])).toEqual(["h264"]);
    expect(allowedCodecs(["vp9", "av1", "vp9"])).toEqual(["h264", "av1", "vp9"]);
    expect(allowedCodecs(undefined)).toEqual(["h264"]);
  });
});
