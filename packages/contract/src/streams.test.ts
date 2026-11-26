import { describe, expect, it } from "vitest";
import { DOWNLOAD_ERROR_KINDS } from "./downloads.ts";
import { STREAM_ERROR_KINDS, StreamJump, StreamRequest, StreamView } from "./streams.ts";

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
  error: null,
};

describe("streams contract", () => {
  it("takes an http(s) link and a quality, the best available by default", () => {
    expect(StreamRequest.parse({ url: "https://www.twitch.tv/somebody" })).toEqual({
      url: "https://www.twitch.tv/somebody",
      quality: "best",
    });
    expect(StreamRequest.parse({ url: "https://x.example/v", quality: "1080" }).quality).toBe(
      "1080",
    );
    expect(StreamRequest.parse({ url: "https://x.example/v", quality: "audio" }).quality).toBe(
      "audio",
    );
    expect(() => StreamRequest.parse({ url: "ftp://x.example/v" })).toThrow();
    expect(() => StreamRequest.parse({ url: "not a link" })).toThrow();
    expect(() => StreamRequest.parse({ url: "https://x.example/v", quality: "2160" })).toThrow();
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
