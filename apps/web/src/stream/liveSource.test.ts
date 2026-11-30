import { describe, expect, it } from "vitest";

import { liveSource } from "./LivePlayer";

/**
 * Which playlist a live stream's player loads (docs/streams.md "Low latency"): its low-latency one
 * while the viewer keeps it on, else the normal one.
 */

const master = "/api/streams/0190a3f2-7c1e-7000-8000-0000000000d1/master.m3u8";

describe("liveSource", () => {
  it("loads the low-latency playlist through hls.js", () => {
    expect(liveSource(master, { native: false, low: true })).toEqual({
      src: `${master}?latency=low`,
      preferPlayback: "mse",
    });
  });

  it("loads the normal playlist when it is turned off", () => {
    expect(liveSource(master, { native: false, low: false })).toEqual({
      src: master,
      preferPlayback: "mse",
    });
  });

  it("keeps Apple's own player on the normal playlist, untried at low latency", () => {
    expect(liveSource(master, { native: true, low: true })).toEqual({
      src: master,
      preferPlayback: "native",
    });
  });
});
