import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { phoneFullscreen, resumeAfterSystemFullscreen } from "./iosFullscreen";

/**
 * Fullscreen on an iPhone, which has no element fullscreen: in the home-screen app the player
 * fills the screen ("fill"); in a Safari tab the video goes to iOS's own player ("native"), and
 * playback that iOS pauses as that player closes goes on.
 */

type Proto = { webkitSetPresentationMode?: unknown };
const proto = HTMLVideoElement.prototype as unknown as Proto;

function env(o: { elementFullscreen?: boolean; standalone?: boolean; navStandalone?: boolean }) {
  return {
    doc: { fullscreenEnabled: o.elementFullscreen ?? false } as unknown as Document,
    win: {
      matchMedia: (q: string) => ({
        matches: q === "(display-mode: standalone)" && o.standalone === true,
      }),
      navigator: { standalone: o.navStandalone },
    } as unknown as Window,
  };
}

describe("phoneFullscreen", () => {
  afterEach(() => {
    delete proto.webkitSetPresentationMode;
  });

  it("is nothing where element fullscreen works: desktop, Android, iPad", () => {
    proto.webkitSetPresentationMode = () => undefined;
    expect(phoneFullscreen(env({ elementFullscreen: true }))).toBeNull();
  });

  it("is nothing where the video has no presentation mode of its own either", () => {
    expect(phoneFullscreen(env({}))).toBeNull();
  });

  it("is iOS's own player in a Safari tab on an iPhone", () => {
    proto.webkitSetPresentationMode = () => undefined;
    expect(phoneFullscreen(env({}))).toBe("native");
  });

  it("fills the screen in the home-screen app", () => {
    proto.webkitSetPresentationMode = () => undefined;
    expect(phoneFullscreen(env({ standalone: true }))).toBe("fill");
    expect(phoneFullscreen(env({ navStandalone: true }))).toBe("fill");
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
    const state = { mode: "inline", paused: false };
    Object.defineProperty(v, "webkitPresentationMode", { get: () => state.mode });
    Object.defineProperty(v, "paused", { get: () => state.paused });
    const set = (mode: "inline" | "fullscreen") => {
      state.mode = mode;
      v.dispatchEvent(new Event("webkitpresentationmodechanged"));
    };
    const pause = () => {
      state.paused = true;
      v.dispatchEvent(new Event("pause"));
    };
    return { v, set, pause };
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

  it("leaves a pause made inside iOS's player, before it closed, alone", () => {
    const { v, set, pause } = video();
    const play = vi.fn();
    const stop = resumeAfterSystemFullscreen(v, play);
    set("fullscreen");
    vi.advanceTimersByTime(5000);
    pause();
    vi.advanceTimersByTime(5000);
    set("inline");
    vi.advanceTimersByTime(1000);
    expect(play).not.toHaveBeenCalled();
    stop();
  });

  it("leaves a video that wasn't playing as it went fullscreen alone", () => {
    const { v, set, pause } = video();
    pause();
    const play = vi.fn();
    const stop = resumeAfterSystemFullscreen(v, play);
    set("fullscreen");
    set("inline");
    vi.advanceTimersByTime(1000);
    expect(play).not.toHaveBeenCalled();
    stop();
  });
});
