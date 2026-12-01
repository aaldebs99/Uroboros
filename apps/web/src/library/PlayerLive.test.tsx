import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Menu } from "@videojs/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { readVolume, storeVolume } from "@/lib/playerPrefs";

import { Player, type PlayerProps } from "./Player";

/**
 * A live stream plays in the same `Player` as a video, on the video skin (docs/streams.md): what
 * `live` changes is the Live button just before the settings button and no mouse click to pause;
 * `mediaKey` swaps the video element alone, inside the same player and container.
 */

const noop = () => undefined;
// jsdom has no popover API, so the skin's menus stay "hidden" to it even when open.
const hidden = { hidden: true } as const;

const base: PlayerProps = {
  src: "/live/master.m3u8",
  title: "Somebody live",
  start: 0,
  autoPlay: false,
  seek: null,
  chapters: [],
  subtitles: [],
  onTime: noop,
  onPause: noop,
  onEnded: noop,
};

const stats = (
  <Menu.Item className="media-menu-trigger-item" onSelect={noop}>
    Stats
  </Menu.Item>
);

const player = (p: Partial<PlayerProps> = {}, extra?: ReactNode) =>
  render(
    <>
      <Player {...base} {...p} />
      {extra}
    </>,
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

describe("Player, live", () => {
  it("has the Live button among the end buttons, just before the settings button", () => {
    const { container } = player({ live: true, settings: stats });
    const live = container.querySelector(".media-live-button");
    expect(live?.closest(".video-controls-end")).not.toBeNull();
    expect(live?.nextElementSibling).toBe(screen.getByRole("button", { name: /settings/i }));
    expect(container.querySelector(".video-controls-start .media-live-button")).toBeNull();
  });

  it("has no Live button on a video", () => {
    const { container } = player({ settings: stats });
    expect(container.querySelector(".media-live-button")).toBeNull();
  });

  it("shows its title over the picture and its own time in the time slot", () => {
    const { container } = player({
      live: true,
      timeline: { slider: <div data-testid="replay" />, time: <span>−1:40</span> },
    });
    expect(container.querySelector(".media-title")).toHaveTextContent("Somebody live");
    expect(screen.getByTestId("replay").closest(".video-controls-content")).not.toBeNull();
    expect(screen.getByText("−1:40").closest(".video-controls-start")).not.toBeNull();
  });

  it("offers Speed in the settings menu, as a video does", () => {
    player({ live: true, settings: stats });
    fireEvent.click(screen.getByRole("button", { name: /settings/i }));
    expect(screen.getByRole("menuitem", { name: /speed/i, ...hidden })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Stats", ...hidden })).toBeInTheDocument();
  });

  it("swaps the video alone when the media key changes, keeping the player and the volume", () => {
    storeVolume({ volume: 0.3, muted: false });
    const { container, rerender } = player({ live: true, mediaKey: "a:0" });
    const shell = container.querySelector(".uro-player");
    const first = container.querySelector("video");
    expect(first?.volume).toBeCloseTo(0.3);
    rerender(<Player {...base} live mediaKey="a:1" />);
    expect(container.querySelector(".uro-player")).toBe(shell);
    const second = container.querySelector("video");
    expect(second).not.toBe(first);
    expect(second?.volume).toBeCloseTo(0.3);
    expect(readVolume()).toEqual({ volume: 0.3, muted: false });
  });
});

describe("a click on the picture", () => {
  /** A mouse click in the middle of the skin, past the double-click window. */
  function clickMiddle(skin: Element) {
    vi.spyOn(skin, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 900, height: 500 }),
    );
    const at = { pointerType: "mouse", button: 0, clientX: 450, clientY: 250 };
    fireEvent.pointerDown(skin, at);
    fireEvent.pointerUp(skin, at);
    vi.advanceTimersByTime(1000);
  }

  function spyPlayback() {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue(undefined);
    return { play, pause };
  }

  it("never plays or pauses a live stream", () => {
    vi.useFakeTimers();
    const { play, pause } = spyPlayback();
    const { container } = player({ live: true });
    clickMiddle(container.querySelector(".video-skin") ?? container);
    expect(play).not.toHaveBeenCalled();
    expect(pause).not.toHaveBeenCalled();
  });

  it("still plays a video", () => {
    vi.useFakeTimers();
    const { play } = spyPlayback();
    const { container } = player();
    clickMiddle(container.querySelector(".video-skin") ?? container);
    expect(play).toHaveBeenCalled();
  });
});
