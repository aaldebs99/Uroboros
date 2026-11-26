import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { DvrSlider } from "./DvrSlider";

/** A live stream's replay slider (docs/streams.md): anywhere in what the window keeps. */

/** A video whose seekable range is `start`–`end`, playing at `at`. */
function video(start: number, end: number, at: number) {
  const v = document.createElement("video");
  let time = at;
  Object.defineProperty(v, "seekable", {
    configurable: true,
    value: { length: 1, start: () => start, end: () => end },
  });
  Object.defineProperty(v, "currentTime", {
    configurable: true,
    get: () => time,
    set: (t: number) => {
      time = t;
    },
  });
  return v;
}

describe("DvrSlider", () => {
  it("spans the replay window, at where playback is, and says how far behind live", () => {
    const ref = createRef<HTMLVideoElement>();
    (ref as { current: HTMLVideoElement }).current = video(100, 400, 250);
    render(<DvrSlider video={ref} onSeek={vi.fn()} />);
    act(() => {
      ref.current?.dispatchEvent(new Event("timeupdate"));
    });
    const slider = screen.getByRole("slider", { name: "Replay" });
    expect(slider).toHaveAttribute("min", "100");
    expect(slider).toHaveAttribute("max", "400");
    expect(slider).toHaveValue("250");
    expect(screen.getByText("2:30 behind live")).toBeInTheDocument();
  });

  it("says Live where the player holds back from the edge: three parts, of up to 10 s", () => {
    const ref = createRef<HTMLVideoElement>();
    (ref as { current: HTMLVideoElement }).current = video(100, 400, 372);
    render(<DvrSlider video={ref} onSeek={vi.fn()} />);
    act(() => {
      ref.current?.dispatchEvent(new Event("timeupdate"));
    });
    expect(screen.getByText("Live")).toBeInTheDocument();
  });

  it("moves playback where it is dragged", () => {
    const ref = createRef<HTMLVideoElement>();
    (ref as { current: HTMLVideoElement }).current = video(100, 400, 390);
    const onSeek = vi.fn();
    render(<DvrSlider video={ref} onSeek={onSeek} />);
    act(() => {
      ref.current?.dispatchEvent(new Event("timeupdate"));
    });
    expect(screen.getByText("Live")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("slider", { name: "Replay" }), { target: { value: "150" } });
    expect(onSeek).toHaveBeenCalledWith(150);
  });
});
