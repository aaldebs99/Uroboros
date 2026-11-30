import { describe, expect, it } from "vitest";

import { streamParts, streamPlayback } from "./streamStats";

/** A stream's Stats panel's own words (docs/streams.md). */

describe("streamPlayback", () => {
  it("says live or on demand, and the quality picked as the Stream dialog names it", () => {
    expect(streamPlayback({ mode: "live", quality: "1080" })).toBe(
      "Live stream · Best up to 1080p",
    );
    expect(streamPlayback({ mode: "on_demand", quality: "best" })).toBe(
      "Video on demand · Best available",
    );
    expect(streamPlayback({ mode: "live", quality: "audio" })).toBe("Live stream · Audio only");
  });

  it("says only stream before the probe tells which", () => {
    expect(streamPlayback({ mode: null, quality: "720" })).toBe("Stream · 720p");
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
