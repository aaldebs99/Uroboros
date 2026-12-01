import { describe, expect, it } from "vitest";

import { streamParts, streamPlayback } from "./streamStats";

/** A stream's Stats panel's own words (docs/streams.md). */

const offers = {
  video: [
    { height: 1080, fps: 60, codecs: ["h264" as const] },
    { height: 720, fps: 30, codecs: ["h264" as const] },
  ],
  audio: true,
};

describe("streamPlayback", () => {
  it("says live or on demand, and the quality it plays as the Quality menu names it", () => {
    expect(streamPlayback({ mode: "live", quality: "1080", offers })).toBe("Live stream · 1080p60");
    expect(streamPlayback({ mode: "on_demand", quality: "720", offers })).toBe(
      "Video on demand · 720p",
    );
    expect(streamPlayback({ mode: "live", quality: "audio", offers })).toBe(
      "Live stream · Audio only",
    );
    expect(streamPlayback({ mode: "on_demand", quality: "best", offers })).toBe(
      "Video on demand · Best available",
    );
  });

  it("says only stream before the probe tells which", () => {
    expect(
      streamPlayback({ mode: null, quality: "best", offers: { video: [], audio: false } }),
    ).toBe("Stream · Best available");
  });
});

describe("streamParts", () => {
  it("is where the parts are, beside the multivariant playlist", () => {
    expect(streamParts("/api/streams/abc/master.m3u8")).toBe("/api/streams/abc");
  });

  it("is nothing before the stream has a playlist", () => {
    expect(streamParts(null)).toBeNull();
  });
});
