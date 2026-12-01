import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LiveTime, LiveTimeline, liveSpan, liveTarget, replayLabel } from "./LiveTimeline";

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

describe("liveTarget", () => {
  const span = { start: 40, edge: 150 };

  it("goes to where live plays from within a second of it, or past it", () => {
    expect(liveTarget(131.5, span, 132)).toBe(132);
    expect(liveTarget(131, span, 132)).toBe(132);
    expect(liveTarget(145, span, 132)).toBe(132);
    expect(liveTarget(160, span, 132)).toBe(132);
  });

  it("plays where it was asked further behind, within the window", () => {
    expect(liveTarget(130.5, span, 132)).toBe(130.5);
    expect(liveTarget(60, span, 132)).toBe(60);
    expect(liveTarget(20, span, 132)).toBe(40);
  });

  it("takes the newest second for live when the player doesn't say, as the Live button does", () => {
    expect(liveTarget(149.5, span, Number.NaN)).toBe(150);
    expect(liveTarget(170, span, Number.NaN)).toBe(150);
    expect(liveTarget(148, span, Number.NaN)).toBe(148);
  });
});

describe("replayLabel", () => {
  it("says how far behind live a spot on the bar is, and Live within a second of the edge", () => {
    expect(replayLabel(130, 150)).toBe("−0:20");
    expect(replayLabel(0, 150)).toBe("−2:30");
    expect(replayLabel(149.5, 150)).toBe("Live");
  });
});

describe("LiveTimeline", () => {
  it("is full at the live edge, spanning the replay window", () => {
    render(<LiveTimeline />);
    const slider = screen.getByRole("slider", { name: "Replay" });
    expect(slider).toHaveAttribute("aria-valuemin", "0");
    expect(slider).toHaveAttribute("aria-valuemax", "150");
    expect(slider).toHaveAttribute("aria-valuenow", "150");
    expect(screen.queryByText(/^−/, { selector: "time" })).not.toBeInTheDocument();
  });

  it("draws where playback is behind live, and the time says how far", () => {
    state = { ...state, currentTime: 50 };
    render(
      <>
        <LiveTimeline />
        <LiveTime />
      </>,
    );
    expect(screen.getByRole("slider", { name: "Replay" })).toHaveAttribute("aria-valuenow", "50");
    expect(screen.getByText("−1:40").closest(".video-controls-time")).not.toBeNull();
  });

  it("shows how far behind live the pointer is in a preview, as a video's timeline shows the time", () => {
    const { container } = render(<LiveTimeline />);
    expect(container.querySelector(".media-slider-preview output")).not.toBeNull();
  });

  it("says nothing of the time at live, where the Live button says so", () => {
    const { container } = render(<LiveTime />);
    expect(container).toBeEmptyDOMElement();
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

  it("goes live when let go within a second of where live plays", () => {
    state = { seekable: [[0, 150]], liveEdgeStart: 130.5, currentTime: 120 };
    render(<LiveTimeline />);
    act(() => {
      fireEvent.keyDown(screen.getByRole("slider", { name: "Replay" }), { key: "ArrowRight" });
    });
    expect(seek).toHaveBeenCalledWith(130.5);
  });

  it("shows nothing until there is a window to scrub", () => {
    state = { ...state, seekable: [] };
    const { container } = render(<LiveTimeline />);
    expect(container).toBeEmptyDOMElement();
  });
});
