import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  coverScreenWhileFilling,
  phoneFullscreen,
  resumeAfterSystemFullscreen,
} from "./iosFullscreen";

/**
 * Fullscreen on an iPhone, which has no element fullscreen: in the home-screen app the player
 * fills the screen ("fill"), out to its edges; in a Safari tab the video goes to iOS's own player
 * ("native"), and playback starts again as that player closes.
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

describe("coverScreenWhileFilling", () => {
  const VIEWPORT = "width=device-width, initial-scale=1.0";
  const THEME = "#010611";

  afterEach(() => {
    document.head.innerHTML = "";
  });

  /** index.html's two tags, and a player container that fills and leaves as the test says. */
  function page() {
    const tag = (name: string, content: string) => {
      const m = document.createElement("meta");
      m.name = name;
      m.content = content;
      document.head.append(m);
      return m;
    };
    const viewport = tag("viewport", VIEWPORT);
    const theme = tag("theme-color", THEME);
    const container = document.createElement("div");
    const fill = (on: boolean) => {
      container.toggleAttribute("data-uro-fill", on);
      container.dispatchEvent(new Event("uro-fillchange"));
    };
    return { viewport, theme, container, fill };
  }

  it("reaches past the notch and blacks the status bar while filling, and gives both back", () => {
    const { viewport, theme, container, fill } = page();
    const stop = coverScreenWhileFilling(container);
    expect(viewport.content).toBe(VIEWPORT);
    fill(true);
    expect(viewport.content).toBe(`${VIEWPORT}, viewport-fit=cover`);
    expect(theme.content).toBe("#000000");
    fill(false);
    expect(viewport.content).toBe(VIEWPORT);
    expect(theme.content).toBe(THEME);
    stop();
  });

  it("gives them back when the player goes while it fills", () => {
    const { viewport, theme, container, fill } = page();
    const stop = coverScreenWhileFilling(container);
    fill(true);
    stop();
    expect(viewport.content).toBe(VIEWPORT);
    expect(theme.content).toBe(THEME);
    fill(true);
    expect(viewport.content).toBe(VIEWPORT);
  });

  it("covers at once a player already filling as it starts (a stream's reload, still filling)", () => {
    const { viewport, container, fill } = page();
    fill(true);
    const stop = coverScreenWhileFilling(container);
    expect(viewport.content).toBe(`${VIEWPORT}, viewport-fit=cover`);
    stop();
    expect(viewport.content).toBe(VIEWPORT);
  });

  it("covers once, however often it is told", () => {
    const { viewport, container, fill } = page();
    const stop = coverScreenWhileFilling(container);
    fill(true);
    fill(true);
    expect(viewport.content).toBe(`${VIEWPORT}, viewport-fit=cover`);
    fill(false);
    expect(viewport.content).toBe(VIEWPORT);
    stop();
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
