import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LiveTimeline, liveSpan } from "./LiveTimeline";

/**
 * A live stream's replay bar, in the player's controls (docs/streams.md): the whole bar is the
 * replay window, full at the live edge, and seeking moves back within what the window keeps.
 */

interface FakeState {
  seekable: [number, number][];
  liveEdgeStart: number;
  currentTime: number;
}
let state: FakeState;
const seek = vi.fn((t: number) => Promise.resolve(t));
const release = vi.fn();
const store = () => ({ ...state, seek, requestControlsLock: () => release });

vi.mock("@videojs/react/live-video", () => ({
  usePlayer: (selector?: (s: ReturnType<typeof store>) => unknown) =>
    selector === undefined ? store() : selector(store()),
}));

beforeEach(() => {
  seek.mockClear();
  state = { seekable: [[0, 150]], liveEdgeStart: 132, currentTime: 130 };
});

describe("liveSpan", () => {
  it("runs from the oldest second kept to the newest, full while playback counts as live", () => {
    // Live from 5 s before where the player says live begins (Video.js's Live button's rule).
    expect(liveSpan([[0, 150]], 132, 130)).toEqual({ start: 0, edge: 150, at: 150 });
    expect(liveSpan([[0, 150]], 132, 145)).toEqual({ start: 0, edge: 150, at: 150 });
    expect(liveSpan([[40, 150]], 132, 50)).toEqual({ start: 40, edge: 150, at: 50 });
  });

  it("takes the window's last ten seconds as live when the player doesn't say", () => {
    expect(liveSpan([[0, 150]], Number.NaN, 100)).toEqual({ start: 0, edge: 150, at: 100 });
    expect(liveSpan([[0, 150]], Number.NaN, 141)).toEqual({ start: 0, edge: 150, at: 150 });
  });

  it("is nothing without a window to scrub", () => {
    expect(liveSpan([], 132, 130)).toBeNull();
    expect(liveSpan([[0, 8]], Number.NaN, 0)).toBeNull();
  });
});

describe("LiveTimeline", () => {
  it("is full at the live edge, spanning the replay window", () => {
    render(<LiveTimeline />);
    const slider = screen.getByRole("slider", { name: "Replay" });
    expect(slider).toHaveAttribute("aria-valuemin", "0");
    expect(slider).toHaveAttribute("aria-valuemax", "150");
    expect(slider).toHaveAttribute("aria-valuenow", "150");
    expect(screen.queryByText(/^−/)).not.toBeInTheDocument();
  });

  it("draws where playback is behind live, and says how far", () => {
    state = { ...state, currentTime: 50 };
    render(<LiveTimeline />);
    expect(screen.getByRole("slider", { name: "Replay" })).toHaveAttribute("aria-valuenow", "50");
    expect(screen.getByText("−1:40")).toBeInTheDocument();
  });

  it("seeks back within the window where it is let go", () => {
    render(<LiveTimeline />);
    act(() => {
      fireEvent.keyDown(screen.getByRole("slider", { name: "Replay" }), { key: "ArrowLeft" });
    });
    expect(seek).toHaveBeenCalledTimes(1);
    const to = seek.mock.calls[0]?.[0] ?? 0;
    expect(to).toBeLessThan(150);
    expect(to).toBeGreaterThan(100);
  });

  it("goes back to where live plays when let go at the edge, not to the newest second", () => {
    // The newest second leaves nothing buffered: at low latency playback would stall at once.
    state = { ...state, currentTime: 50 };
    render(<LiveTimeline />);
    act(() => {
      fireEvent.keyDown(screen.getByRole("slider", { name: "Replay" }), { key: "End" });
    });
    expect(seek).toHaveBeenCalledWith(132);
  });

  it("shows nothing until there is a window to scrub", () => {
    state = { ...state, seekable: [] };
    const { container } = render(<LiveTimeline />);
    expect(container).toBeEmptyDOMElement();
  });
});
