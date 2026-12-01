import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { seekOrJump, StreamTime, StreamTimeline } from "./StreamTimeline";

/**
 * A video on demand's timeline, in the player's controls (docs/streams.md): the video's whole
 * length, what is pulled shaded; a spot in what's pulled seeks, any other jumps.
 */

const release = vi.fn();
vi.mock("@videojs/react/video", () => ({
  usePlayer: () => ({ requestControlsLock: () => release }),
}));

const PULLED = { startS: 1798, endS: 1830 };

function renderTimeline() {
  const onSeek = vi.fn();
  const onJump = vi.fn();
  const { container } = render(
    <StreamTimeline
      duration={3600}
      pulled={PULLED}
      position={1800}
      onSeek={onSeek}
      onJump={onJump}
    />,
  );
  return { slider: screen.getByRole("slider", { name: "Position" }), container, onSeek, onJump };
}

beforeEach(() => {
  release.mockClear();
});

describe("seekOrJump", () => {
  it("seeks within what is pulled, its ends included", () => {
    expect(seekOrJump(1810, 3600, PULLED)).toEqual({ seek: 1810 });
    expect(seekOrJump(1798, 3600, PULLED)).toEqual({ seek: 1798 });
    expect(seekOrJump(1830, 3600, PULLED)).toEqual({ seek: 1830 });
  });

  it("jumps anywhere else, kept within the video", () => {
    expect(seekOrJump(360, 3600, PULLED)).toEqual({ jump: 360 });
    expect(seekOrJump(1831, 3600, PULLED)).toEqual({ jump: 1831 });
    expect(seekOrJump(-4, 3600, PULLED)).toEqual({ jump: 0 });
    expect(seekOrJump(4000, 3600, PULLED)).toEqual({ jump: 3600 });
  });

  it("jumps when nothing is pulled yet", () => {
    expect(seekOrJump(10, 3600, null)).toEqual({ jump: 10 });
  });
});

describe("StreamTimeline", () => {
  it("spans the whole video, at where playback is", () => {
    const { slider } = renderTimeline();
    expect(slider).toHaveAttribute("aria-valuemin", "0");
    expect(slider).toHaveAttribute("aria-valuemax", "3600");
    expect(slider).toHaveAttribute("aria-valuenow", "1800");
  });

  it("shades what has been pulled", () => {
    const { container } = renderTimeline();
    const pulled = container.querySelector<HTMLElement>(".uro-stream-pulled");
    expect(pulled?.style.left).toBe(`${String((1798 / 3600) * 100)}%`);
    expect(pulled?.style.width).toBe(`${String((32 / 3600) * 100)}%`);
  });

  it("seeks within what is pulled", () => {
    const { slider, onSeek, onJump } = renderTimeline();
    act(() => {
      fireEvent.keyDown(slider, { key: "ArrowRight" });
    });
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek.mock.calls[0]?.[0]).toBeCloseTo(1805);
    expect(onJump).not.toHaveBeenCalled();
  });

  it("shows the time under the pointer in a preview, as a video's timeline does", () => {
    const { container } = renderTimeline();
    expect(container.querySelector(".media-slider-preview output")).not.toBeNull();
  });

  it("shows nothing until the video has a length", () => {
    const { container } = render(
      <StreamTimeline duration={0} pulled={null} position={0} onSeek={vi.fn()} onJump={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("jumps anywhere else", () => {
    const { slider, onSeek, onJump } = renderTimeline();
    act(() => {
      fireEvent.keyDown(slider, { key: "Home" });
    });
    expect(onJump).toHaveBeenCalledWith(0);
    expect(onSeek).not.toHaveBeenCalled();
  });
});

describe("StreamTime", () => {
  it("says where playback is in the whole video", () => {
    const { container } = render(<StreamTime position={1800} duration={3600} />);
    expect(container.textContent).toBe("30:00/1:00:00");
    expect(container.firstElementChild).toHaveClass("media-time-group", "video-controls-time");
  });
});
