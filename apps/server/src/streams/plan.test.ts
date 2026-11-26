import { parseInfo, type ProbeResult } from "@uroboros/ytdlp";
import { fixture } from "@uroboros/ytdlp/testing";
import { describe, expect, it } from "vitest";
import { planStream } from "./plan.ts";

/** What a stream's probe decides (docs/streams.md). */

async function video(overrides: Record<string, unknown>): Promise<ProbeResult> {
  const raw = JSON.parse(await fixture("probe-video.json")) as Record<string, unknown>;
  return parseInfo({ ...raw, ...overrides });
}

describe("planStream", () => {
  it("streams an H.264 and AAC choice on demand, copying both", async () => {
    expect(planStream(await video({ format_id: "134+140" }), "1080")).toEqual({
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
    );
    expect(outcome).toMatchObject({ kind: "stream", mode: "live" });
  });

  it("encodes audio that isn't AAC, naming the AAC it becomes", async () => {
    const outcome = planStream(await video({ format_id: "134+251" }), "1080");
    expect(outcome).toMatchObject({
      kind: "stream",
      plan: { copyAudio: false, codecs: ["avc1.4D401E", "mp4a.40.2"] },
    });
  });

  it("refuses video that isn't H.264, saying at which quality", async () => {
    expect(planStream(await video({}), "720")).toEqual({
      kind: "unsupported",
      message: "This video has no H.264 version at 720p.",
    });
  });

  it("refuses video with no H.264 at all for the best quality", async () => {
    expect(planStream(await video({}), "best")).toEqual({
      kind: "unsupported",
      message: "This video has no H.264 version at any quality.",
    });
  });

  it("takes the audio alone for an audio stream", async () => {
    expect(planStream(await video({ format_id: "140" }), "audio")).toMatchObject({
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
    expect(planStream(upcoming, "1080")).toEqual({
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
    expect(planStream(raw, "720")).toMatchObject({
      kind: "stream",
      plan: { copyAudio: false, codecs: ["avc1.4D401F", "mp4a.40.2"] },
    });
  });

  it("refuses a video yt-dlp found nothing to stream in", async () => {
    expect(planStream(await video({ formats: [], format_id: null }), "1080")).toEqual({
      kind: "unsupported",
      message: "yt-dlp found nothing to stream in this video.",
    });
  });

  it("refuses a playlist or a channel that isn't live", async () => {
    const playlist = parseInfo(JSON.parse(await fixture("probe-playlist.json")));
    expect(planStream(playlist, "1080")).toEqual({ kind: "not_a_stream" });
  });

  it("names a plain h264 codec as H.264 High, and guesses a bandwidth nobody gave", async () => {
    const raw = await video({
      format_id: "x",
      formats: [{ format_id: "x", vcodec: "h264", acodec: "aac", height: 720, width: 1280 }],
    });
    expect(planStream(raw, "720")).toMatchObject({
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
