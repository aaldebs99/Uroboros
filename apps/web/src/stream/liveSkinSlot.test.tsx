import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Menu } from "@videojs/react";
import {
  LiveVideoPlayer,
  NeutralLiveVideoSkin,
  Video as LiveVideo,
} from "@videojs/react/live-video";
import { LiveSettingsSlot } from "@videojs/react/live-video/settings-slot";
import { LiveTimelineSlot } from "@videojs/react/live-video/timeline-slot";
import { NeutralVideoSkin, Video, VideoPlayer } from "@videojs/react/video";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * What patches/@videojs__react.patch changes in the live skin: a timeline slot above its buttons,
 * a settings slot that gives it the video skin's settings button, and no click to pause.
 */

// jsdom has no popover API, so the skin's menus stay "hidden" to it even when open.
const hidden = { hidden: true } as const;

function live(children: ReactNode, wrap: (skin: ReactNode) => ReactNode = (s) => s) {
  return render(
    <LiveVideoPlayer>
      {wrap(
        <NeutralLiveVideoSkin>
          <LiveVideo />
          {children}
        </NeutralLiveVideoSkin>,
      )}
    </LiveVideoPlayer>,
  );
}

describe("the live skin's timeline slot", () => {
  it("puts what it holds in the control bar", () => {
    live(null, (skin) => (
      <LiveTimelineSlot.Provider value={<div data-testid="timeline" />}>
        {skin}
      </LiveTimelineSlot.Provider>
    ));
    expect(screen.getByTestId("timeline").closest(".video-controls-content")).not.toBeNull();
  });

  it("adds nothing when it holds nothing", () => {
    const { container } = live(null);
    expect(container.querySelector(".video-controls-content")).not.toBeNull();
  });
});

describe("the live skin's settings slot", () => {
  it("adds a settings button among the end buttons, whose menu holds what the slot gives", () => {
    live(null, (skin) => (
      <LiveSettingsSlot.Provider
        value={
          <Menu.Item className="media-menu-trigger-item" onSelect={() => undefined}>
            Stats
          </Menu.Item>
        }
      >
        {skin}
      </LiveSettingsSlot.Provider>
    ));
    const settings = screen.getByRole("button", { name: /settings/i });
    expect(settings.closest(".video-controls-end")).not.toBeNull();
    fireEvent.click(settings);
    expect(screen.getByRole("menuitem", { name: "Stats", ...hidden })).toBeInTheDocument();
  });

  it("adds no settings button when it holds nothing", () => {
    live(null);
    expect(screen.queryByRole("button", { name: /settings/i })).toBeNull();
  });
});

describe("the live skin's Live button", () => {
  it("sits among the end buttons, just before the settings button, clear of the volume", () => {
    const { container } = live(null, (skin) => (
      <LiveSettingsSlot.Provider
        value={
          <Menu.Item className="media-menu-trigger-item" onSelect={() => undefined}>
            Stats
          </Menu.Item>
        }
      >
        {skin}
      </LiveSettingsSlot.Provider>
    ));
    const button = container.querySelector(".media-live-button");
    expect(button?.closest(".video-controls-end")).not.toBeNull();
    expect(button?.nextElementSibling).toBe(screen.getByRole("button", { name: /settings/i }));
    expect(container.querySelector(".video-controls-start .media-live-button")).toBeNull();
  });
});

describe("a click on the picture", () => {
  afterEach(() => {
    // Unmounted while the fake timers stand: the player cancels its animation frames as it goes.
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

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
    const { container } = live(null);
    clickMiddle(container.querySelector(".video-skin") ?? container);
    expect(play).not.toHaveBeenCalled();
    expect(pause).not.toHaveBeenCalled();
  });

  it("still plays a video in the video skin", () => {
    vi.useFakeTimers();
    const { play } = spyPlayback();
    const { container } = render(
      <VideoPlayer>
        <NeutralVideoSkin>
          <Video />
        </NeutralVideoSkin>
      </VideoPlayer>,
    );
    clickMiddle(container.querySelector(".video-skin") ?? container);
    expect(play).toHaveBeenCalled();
  });
});
