import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LiveRefill, type LiveMedia } from "./liveRefill";

/**
 * A low-latency live stream kept playing (docs/streams.md "Low latency"): after it runs dry it
 * waits for a few seconds to be buffered before it goes on, and a player making no progress at all
 * is reloaded.
 */

function media(at: number, bufferedTo: number) {
  const m = Object.assign(new EventTarget(), {
    currentTime: at,
    paused: false,
    playbackRate: 1,
    readyState: 4,
    to: bufferedTo,
    get buffered() {
      return { length: 1, start: () => 0, end: () => m.to } as unknown as TimeRanges;
    },
  });
  return m;
}
const waiting = (m: LiveMedia) => m.dispatchEvent(new Event("waiting"));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("LiveRefill", () => {
  it("holds a stream that ran dry until a few seconds are buffered, then goes on", () => {
    const m = media(10, 10.2);
    const stop = new LiveRefill(m, vi.fn()).start();
    waiting(m);
    expect(m.playbackRate).toBe(0);
    // One burst: 2 s, not enough to outlast the next one's coming late.
    m.to = 12.2;
    vi.advanceTimersByTime(500);
    expect(m.playbackRate).toBe(0);
    m.to = 13.2;
    vi.advanceTimersByTime(500);
    expect(m.playbackRate).toBe(1);
    stop();
  });

  it("goes on at the viewer's own speed, not at 1×", () => {
    const m = Object.assign(media(10, 10.2), { playbackRate: 1.5 });
    const stop = new LiveRefill(m, vi.fn()).start();
    waiting(m);
    expect(m.playbackRate).toBe(0);
    m.to = 13.5;
    vi.advanceTimersByTime(500);
    expect(m.playbackRate).toBe(1.5);
    stop();
  });

  it("leaves a wait with seconds buffered alone", () => {
    const m = media(10, 14);
    const stop = new LiveRefill(m, vi.fn()).start();
    waiting(m);
    expect(m.playbackRate).toBe(1);
    stop();
  });

  it("reloads the player when playback makes no progress for 8 s, not while paused", () => {
    const m = media(10, 10);
    const stuck = vi.fn();
    const stop = new LiveRefill(m, stuck, () => Date.now()).start();
    vi.advanceTimersByTime(7000);
    expect(stuck).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1500);
    expect(stuck).toHaveBeenCalledTimes(1);
    m.paused = true;
    vi.advanceTimersByTime(20_000);
    expect(stuck).toHaveBeenCalledTimes(1);
    stop();
  });

  it("reloads a player that loaded nothing, paused as its autoplay waits on data", () => {
    // A reload while the server was still away: its engine gave up on the playlist.
    const m = Object.assign(media(0, 0), { paused: true, readyState: 0 });
    const stuck = vi.fn();
    const stop = new LiveRefill(m, stuck, () => Date.now()).start();
    vi.advanceTimersByTime(8500);
    expect(stuck).toHaveBeenCalledTimes(1);
    // Once it has data, a pause is the viewer's (or the browser's, blocking autoplay): left alone.
    m.readyState = 2;
    vi.advanceTimersByTime(20_000);
    expect(stuck).toHaveBeenCalledTimes(1);
    stop();
  });

  it("goes on at the normal rate once stopped mid-hold", () => {
    const m = media(10, 10.1);
    const stop = new LiveRefill(m, vi.fn()).start();
    waiting(m);
    stop();
    expect(m.playbackRate).toBe(1);
  });
});
