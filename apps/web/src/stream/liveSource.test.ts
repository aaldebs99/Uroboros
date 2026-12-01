import { describe, expect, it } from "vitest";

import { liveSource } from "./LivePlayer";

/**
 * Which playlist a live stream's player loads (docs/streams.md "Low latency"): its low-latency one
 * while the viewer keeps it on, else the normal one.
 */

const master = "/api/streams/0190a3f2-7c1e-7000-8000-0000000000d1/master.m3u8";

describe("liveSource", () => {
  it("loads the low-latency playlist where hls.js plays it", () => {
    expect(liveSource(master, { native: false, low: true })).toBe(`${master}?latency=low`);
  });

  it("loads the normal playlist when it is turned off", () => {
    expect(liveSource(master, { native: false, low: false })).toBe(master);
  });

  it("keeps Apple's own player on the normal playlist, untried at low latency", () => {
    expect(liveSource(master, { native: true, low: true })).toBe(master);
  });
});
