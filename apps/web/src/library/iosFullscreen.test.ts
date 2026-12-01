import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resumeAfterSystemFullscreen, usesIosPlayer } from "./iosFullscreen";

/**
 * Fullscreen on an iPhone, which has no element fullscreen, in a Safari tab and the home-screen app
 * alike: the video goes to iOS's own player, and playback starts again as that player closes.
 */

type Proto = { webkitSetPresentationMode?: unknown };
const proto = HTMLVideoElement.prototype as unknown as Proto;

const doc = (elementFullscreen: boolean) => ({
  doc: { fullscreenEnabled: elementFullscreen } as unknown as Document,
});

describe("usesIosPlayer", () => {
  afterEach(() => {
    delete proto.webkitSetPresentationMode;
  });

  it("is false where element fullscreen works: desktop, Android, iPad", () => {
    proto.webkitSetPresentationMode = () => undefined;
    expect(usesIosPlayer(doc(true))).toBe(false);
  });

  it("is false where the video has no presentation mode of its own either", () => {
    expect(usesIosPlayer(doc(false))).toBe(false);
  });

  it("is true on an iPhone, the home-screen app included", () => {
    proto.webkitSetPresentationMode = () => undefined;
    expect(usesIosPlayer(doc(false))).toBe(true);
  });
});

describe("resumeAfterSystemFullscreen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A video whose presentation mode and pause state the test sets. */
  function video() {
    const v = document.createElement("video");
    const state = { mode: "inline", paused: false, ended: false };
    Object.defineProperty(v, "webkitPresentationMode", { get: () => state.mode });
    Object.defineProperty(v, "paused", { get: () => state.paused });
    Object.defineProperty(v, "ended", { get: () => state.ended });
    const set = (mode: "inline" | "fullscreen") => {
      state.mode = mode;
      v.dispatchEvent(new Event("webkitpresentationmodechanged"));
    };
    const pause = () => {
      state.paused = true;
      v.dispatchEvent(new Event("pause"));
    };
    const end = () => {
      state.ended = true;
      pause();
    };
    return { v, set, pause, end };
  }

  it("plays again when iOS pauses the video a beat after its player closes", () => {
    const { v, set, pause } = video();
    const play = vi.fn();
    const stop = resumeAfterSystemFullscreen(v, play);
    set("fullscreen");
    vi.advanceTimersByTime(30_000);
    set("inline");
    vi.advanceTimersByTime(120);
    pause();
    vi.advanceTimersByTime(500);
    expect(play).toHaveBeenCalledTimes(1);
    stop();
  });

  it("plays again when iOS paused it just before its close was told", () => {
    const { v, set, pause } = video();
    const play = vi.fn();
    const stop = resumeAfterSystemFullscreen(v, play);
    set("fullscreen");
    pause();
    set("inline");
    vi.advanceTimersByTime(500);
    expect(play).toHaveBeenCalledTimes(1);
    stop();
  });

  it("plays again whatever happened inside iOS's player: a pause made there too", () => {
    const { v, set, pause } = video();
    const play = vi.fn();
    const stop = resumeAfterSystemFullscreen(v, play);
    set("fullscreen");
    vi.advanceTimersByTime(5000);
    pause();
    vi.advanceTimersByTime(5000);
    set("inline");
    vi.advanceTimersByTime(1000);
    expect(play).toHaveBeenCalledTimes(1);
    stop();
  });

  it("leaves a video that ended inside iOS's player at its end", () => {
    const { v, set, end } = video();
    const play = vi.fn();
    const stop = resumeAfterSystemFullscreen(v, play);
    set("fullscreen");
    end();
    set("inline");
    vi.advanceTimersByTime(2000);
    expect(play).not.toHaveBeenCalled();
    stop();
  });

  it("leaves a pause made well after the close alone", () => {
    const { v, set, pause } = video();
    const play = vi.fn();
    const stop = resumeAfterSystemFullscreen(v, play);
    set("fullscreen");
    set("inline");
    vi.advanceTimersByTime(5000);
    pause();
    vi.advanceTimersByTime(2000);
    expect(play).not.toHaveBeenCalled();
    stop();
  });
});
