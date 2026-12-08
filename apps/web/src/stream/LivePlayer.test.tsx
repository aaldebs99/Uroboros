import { act, fireEvent, render } from "@testing-library/react";
import type { Ref, VideoHTMLAttributes } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { storeLowLatency } from "@/lib/playerPrefs";
import { streamView } from "@/test/streams";

import { LivePlayer } from "./LivePlayer";
import { streamStats } from "./StreamStats";
import type * as StatsModule from "./StreamStats";

/**
 * A live stream's player reloads (a stall it doesn't get out of, a Quality switch) without leaving
 * fullscreen: only its video is swapped, inside the same player and container (docs/streams.md
 * "Low latency").
 */

// jsdom has no MediaSource for hls.js: a plain video stands in.
vi.mock("@videojs/react/media/hlsjs-video", () => ({
  HlsJsVideo: (p: { ref?: Ref<HTMLVideoElement> } & VideoHTMLAttributes<HTMLVideoElement>) => (
    <video
      ref={p.ref}
      aria-label={p["aria-label"]}
      autoPlay={p.autoPlay}
      onError={p.onError}
      playsInline
    />
  ),
}));

// The settings menu's rows, as the player is given them.
vi.mock("./StreamStats", async (original) => {
  const real = await original<typeof StatsModule>();
  return { ...real, streamStats: vi.fn(real.streamStats) };
});

const stats = { on: false, set: () => undefined };

beforeEach(() => {
  vi.useFakeTimers();
  // A video that plays, though jsdom's never moves on: it makes no progress.
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockReturnValue(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("LivePlayer on Apple's own player", () => {
  it("loads its low-latency playlist and offers the Low latency row, as hls.js's does", () => {
    const view = streamView();
    render(<LivePlayer view={view} native stats={stats} quality={null} />);
    expect(document.querySelector("video")?.getAttribute("src")).toBe(
      `${view.masterUrl ?? ""}?latency=low&player=native`,
    );
    expect(vi.mocked(streamStats).mock.lastCall?.[2]).toMatchObject({ on: true });
  });
});

describe("LivePlayer", () => {
  it("reloads a stream stuck for 8 s by swapping its video alone, so fullscreen stays", async () => {
    const { container } = render(
      <LivePlayer view={streamView()} native={false} stats={stats} quality={null} />,
    );
    const player = container.querySelector(".uro-player");
    const video = container.querySelector("video");
    expect(player).not.toBeNull();
    expect(video).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(8500));
    expect(container.querySelector(".uro-player")).toBe(player);
    expect(container.querySelector("video")).not.toBe(video);
  });

  it("loads another pull (a Quality switch) in the same player", () => {
    const view = streamView();
    const { container, rerender } = render(
      <LivePlayer view={view} native={false} stats={stats} quality={null} />,
    );
    const player = container.querySelector(".uro-player");
    const video = container.querySelector("video");
    rerender(
      <LivePlayer
        view={{ ...view, streamId: "0190a3f2-7c1e-7000-8000-0000000000f2" }}
        native={false}
        stats={stats}
        quality={null}
      />,
    );
    expect(container.querySelector(".uro-player")).toBe(player);
    expect(container.querySelector("video")).not.toBe(video);
  });

  it("backs off a player that keeps failing, 2 s doubling to 30 s, and from 2 s again once it plays", async () => {
    // Low latency off: no stall reloads, only the failures'.
    storeLowLatency(false);
    const { container } = render(
      <LivePlayer view={streamView()} native={false} stats={stats} quality={null} />,
    );
    const video = () => container.querySelector("video") as HTMLVideoElement;
    /** Fails the current video; true when it was reloaded after exactly `ms`. */
    async function failsAndReloadsAfter(ms: number) {
      const failed = video();
      fireEvent.error(failed);
      await act(() => vi.advanceTimersByTimeAsync(ms - 1));
      if (video() !== failed) return false;
      await act(() => vi.advanceTimersByTimeAsync(1));
      return video() !== failed;
    }
    for (const ms of [2000, 4000, 8000, 16_000, 30_000, 30_000]) {
      expect(await failsAndReloadsAfter(ms)).toBe(true);
    }
    fireEvent.playing(video());
    expect(await failsAndReloadsAfter(2000)).toBe(true);
  });
});
