import { describe, expect, it } from "vitest";

import { liveSource } from "./LivePlayer";

/**
 * Which playlist a live stream's player loads (docs/streams.md "Low latency"): its low-latency one
 * while the viewer keeps it on, hls.js catching up when a little behind; else the normal one.
 */

const master = "/api/streams/0190a3f2-7c1e-7000-8000-0000000000d1/master.m3u8";

describe("liveSource", () => {
  it("loads the low-latency playlist through hls.js, catching up when a little behind", () => {
    expect(liveSource(master, { native: false, low: true })).toEqual({
      src: `${master}?latency=low`,
      preferPlayback: "mse",
      engine: { hlsJs: { maxLiveSyncPlaybackRate: 1.5 } },
    });
  });

  it("loads the normal playlist when it is turned off", () => {
    expect(liveSource(master, { native: false, low: false })).toEqual({
      src: master,
      preferPlayback: "mse",
      engine: { hlsJs: {} },
    });
  });

  it("keeps Apple's own player on the normal playlist, untried at low latency", () => {
    expect(liveSource(master, { native: true, low: true })).toMatchObject({
      src: master,
      preferPlayback: "native",
    });
  });

  it("gives the same engine settings each time, so the player isn't rebuilt on a render", () => {
    const a = liveSource(master, { native: false, low: true });
    const b = liveSource(master, { native: false, low: true });
    expect(a.engine.hlsJs).toBe(b.engine.hlsJs);
  });
});
