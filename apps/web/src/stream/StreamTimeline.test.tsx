import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StreamTimeline } from "./StreamTimeline";

/** A video on demand's full-length timeline (docs/streams.md): seek in what's pulled, jump out of it. */

const rect = { left: 0, top: 0, width: 1000, height: 8, right: 1000, bottom: 8, x: 0, y: 0 };

function renderTimeline() {
  const onSeek = vi.fn();
  const onJump = vi.fn();
  render(
    <StreamTimeline
      duration={3600}
      pulled={{ startS: 1798, endS: 1830 }}
      position={1800}
      onSeek={onSeek}
      onJump={onJump}
    />,
  );
  const slider = screen.getByRole("slider", { name: "Position" });
  vi.spyOn(slider, "getBoundingClientRect").mockReturnValue({ ...rect, toJSON: () => rect });
  return { slider, onSeek, onJump };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("StreamTimeline", () => {
  it("shows where playback is in the whole video", () => {
    const { slider } = renderTimeline();
    expect(slider).toHaveAttribute("aria-valuemin", "0");
    expect(slider).toHaveAttribute("aria-valuemax", "3600");
    expect(slider).toHaveAttribute("aria-valuenow", "1800");
    expect(slider).toHaveAttribute("aria-valuetext", "30:00 of 1:00:00");
    expect(screen.getByText("30:00 / 1:00:00")).toBeInTheDocument();
  });

  it("gives a finger a 44px target around its thin bar", () => {
    const { slider } = renderTimeline();
    expect(slider).toHaveClass("h-11");
    expect(screen.getByTestId("track")).toHaveClass("h-2");
  });

  it("shades what has been pulled", () => {
    renderTimeline();
    const pulled = screen.getByTestId("pulled");
    expect(pulled.style.left).toBe(`${String((1798 / 3600) * 100)}%`);
    expect(pulled.style.width).toBe(`${String((32 / 3600) * 100)}%`);
  });

  it("seeks within what is pulled, and jumps anywhere else", () => {
    const { slider, onSeek, onJump } = renderTimeline();
    fireEvent.click(slider, { clientX: 501 });
    expect(onSeek).toHaveBeenCalledWith(1803.6);
    fireEvent.click(slider, { clientX: 100 });
    expect(onJump).toHaveBeenCalledWith(360);
  });

  it("steps 5 seconds with the arrows, and goes back to the start with Home", () => {
    const { slider, onSeek, onJump } = renderTimeline();
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(onSeek).toHaveBeenCalledWith(1805);
    fireEvent.keyDown(slider, { key: "Home" });
    expect(onJump).toHaveBeenCalledWith(0);
  });
});
