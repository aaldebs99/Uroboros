import { act, render } from "@testing-library/react";
import type { Ref, VideoHTMLAttributes } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { streamView } from "@/test/streams";

import { LivePlayer } from "./LivePlayer";

/**
 * A live stream's player reloads (a stall it doesn't get out of, a Quality switch) without leaving
 * fullscreen: only its video is swapped, inside the same player and container (docs/streams.md
 * "Low latency").
 */

// jsdom has no MediaSource for hls.js: a plain video stands in.
vi.mock("@videojs/react/media/hlsjs-video", () => ({
  HlsJsVideo: (p: { ref?: Ref<HTMLVideoElement> } & VideoHTMLAttributes<HTMLVideoElement>) => (
    <video ref={p.ref} aria-label={p["aria-label"]} autoPlay={p.autoPlay} playsInline />
  ),
}));

const stats = { on: false, set: () => undefined };

beforeEach(() => {
  vi.useFakeTimers();
  // A video that plays, though jsdom's never moves on: it makes no progress.
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockReturnValue(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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
});
