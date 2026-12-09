import { describe, expect, it } from "vitest";
import { DOWNLOAD_ERROR_KINDS } from "./downloads.ts";
import {
  STREAM_ERROR_KINDS,
  StreamJump,
  StreamQuality,
  StreamRequest,
  StreamSwitch,
  StreamView,
} from "./streams.ts";

/** Streams (docs/streams.md): a link watched while the server pulls it, live or on demand. */

const running = {
  id: "0b5a7c1e-6f43-4f6e-9d1c-0a8b3a2c6e11",
  url: "https://www.twitch.tv/somebody",
  quality: "1080",
  state: "running",
  mode: "live",
  title: "Somebody's stream",
  channel: "somebody",
  thumbnailUrl: null,
  releaseAt: null,
  duration: null,
  period: null,
  pulled: { startS: 0, endS: 600 },
  viewers: 2,
  masterUrl: "/api/streams/0b5a7c1e-6f43-4f6e-9d1c-0a8b3a2c6e11/master.m3u8",
  video: { codec: "h264", height: 1080 },
  streamId: "6c1f2d0a-3b5e-4a7d-8c9f-1e2d3c4b5a69",
  offers: {
    video: [
      { height: 1080, fps: 60, codecs: ["h264"] },
      { height: 720, fps: 60, codecs: ["h264"] },
      { height: 160, fps: 30, codecs: ["h264"] },
    ],
    audio: true,
  },
  switching: null,
  switchError: null,
  error: null,
  vod: null,
};

describe("streams contract", () => {
  it("takes an http(s) link and no quality: a stream starts at the best available", () => {
    expect(StreamRequest.parse({ url: "https://www.twitch.tv/somebody" })).toEqual({
      url: "https://www.twitch.tv/somebody",
      videoCodecs: [],
    });
    expect(StreamRequest.parse({ url: "https://x.example/v", quality: "720" })).toEqual({
      url: "https://x.example/v",
      videoCodecs: [],
    });
    expect(() => StreamRequest.parse({ url: "ftp://x.example/v" })).toThrow();
    expect(() => StreamRequest.parse({ url: "not a link" })).toThrow();
  });

  it("names a quality as the best available, the audio alone, or a height the source offers", () => {
    for (const q of ["best", "audio", "2160", "1080", "160", "4320"]) {
      expect(StreamQuality.parse(q)).toBe(q);
    }
    for (const q of ["1080p", "0", "080", "12345", "worst", ""]) {
      expect(StreamQuality.safeParse(q).success).toBe(false);
    }
  });

  it("lists the heights the source offers, each with its codecs, and whether it has audio alone", () => {
    const view = StreamView.parse(running);
    expect(view.offers.video.map((o) => o.height)).toEqual([1080, 720, 160]);
    expect(view.offers.audio).toBe(true);
    expect(view.streamId).toBe(running.streamId);
    expect(StreamView.parse({ ...running, switching: "720" }).switching).toBe("720");
    expect(() =>
      StreamView.parse({
        ...running,
        offers: { video: [{ height: 720, fps: null, codecs: ["hevc"] }], audio: false },
      }),
    ).toThrow();
  });

  it("switches to a height or the audio alone, where a video on demand plays now", () => {
    expect(StreamSwitch.parse({ quality: "720", videoCodecs: ["vp9"], at: 61.5 })).toEqual({
      quality: "720",
      videoCodecs: ["vp9"],
      at: 61.5,
    });
    expect(StreamSwitch.parse({ quality: "audio" })).toEqual({ quality: "audio", videoCodecs: [] });
    expect(StreamSwitch.safeParse({ quality: "best" }).success).toBe(false);
    expect(StreamSwitch.safeParse({ quality: "720", at: -1 }).success).toBe(false);
  });

  it("takes the video codecs a browser decodes smoothly, none said meaning H.264 alone", () => {
    const req = StreamRequest.parse({ url: "https://x.example/v", videoCodecs: ["av1", "vp9"] });
    expect(req.videoCodecs).toEqual(["av1", "vp9"]);
    expect(() =>
      StreamRequest.parse({ url: "https://x.example/v", videoCodecs: ["hevc"] }),
    ).toThrow();
  });

  it("says a stream's video codec and height, and none for audio alone", () => {
    expect(StreamView.parse({ ...running, video: { codec: "av1", height: 2160 } }).video).toEqual({
      codec: "av1",
      height: 2160,
    });
    expect(StreamView.parse({ ...running, video: null }).video).toBeNull();
    expect(() => StreamView.parse({ ...running, video: { codec: "vp8", height: 720 } })).toThrow();
  });

  it("takes a link typed without https:// as https, as a download does", () => {
    expect(StreamRequest.parse({ url: "twitch.tv/somebody" }).url).toBe(
      "https://twitch.tv/somebody",
    );
    expect(StreamRequest.parse({ url: "  https://x.example/v  " }).url).toBe("https://x.example/v");
  });

  it("parses a running live view, and an upcoming one with its start", () => {
    expect(StreamView.parse(running).state).toBe("running");
    const upcoming = {
      ...running,
      state: "upcoming",
      mode: null,
      releaseAt: "2026-11-28T18:05:00.000Z",
      pulled: null,
      masterUrl: null,
    };
    expect(StreamView.parse(upcoming).releaseAt).toBe("2026-11-28T18:05:00.000Z");
  });

  it("has every download error kind plus a stream's own", () => {
    expect([...STREAM_ERROR_KINDS].sort()).toEqual(
      [...DOWNLOAD_ERROR_KINDS, "not_a_stream", "unsupported_stream", "lost"].sort(),
    );
  });

  it("jumps to a second at or after the start", () => {
    expect(StreamJump.parse({ at: 1800.5 })).toEqual({ at: 1800.5 });
    expect(() => StreamJump.parse({ at: -1 })).toThrow();
  });
});
