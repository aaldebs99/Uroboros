import { fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Player } from "@/library/Player";

import { LiveSpeed } from "./LiveTimeline";

/**
 * Speed on a live stream (docs/streams.md): faster than 1× catches up through the replay, but at
 * the live edge there is nothing ahead to play faster, so it goes back to 1×. jsdom's video says
 * nothing of where live begins, so live is the window's newest second, 150.
 */

const noop = () => undefined;

/** Replaces a media property on every video for one test. */
function stub(name: "readyState" | "seekable", value: unknown): () => void {
  const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, name);
  Object.defineProperty(HTMLMediaElement.prototype, name, {
    configurable: true,
    get: () => value,
  });
  return () => {
    if (desc) Object.defineProperty(HTMLMediaElement.prototype, name, desc);
  };
}

const restores: (() => void)[] = [];
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
});

function liveAt(at: number, rate: number) {
  restores.push(
    stub("readyState", 4),
    stub("seekable", { length: 1, start: () => 0, end: () => 150 }),
  );
  const { container } = render(
    <Player
      live
      src="/live/master.m3u8"
      title="live"
      start={0}
      autoPlay={false}
      seek={null}
      chapters={[]}
      subtitles={[]}
      onTime={noop}
      onPause={noop}
      onEnded={noop}
      overlay={<LiveSpeed />}
    />,
  );
  const video = container.querySelector("video") as HTMLVideoElement;
  video.currentTime = at;
  video.playbackRate = rate;
  fireEvent(video, new Event("progress"));
  fireEvent(video, new Event("ratechange"));
  fireEvent(video, new Event("timeupdate"));
  return video;
}

describe("LiveSpeed", () => {
  it("brings a faster speed back to 1× at the live edge", async () => {
    const video = liveAt(149.5, 1.5);
    await waitFor(() => {
      expect(video.playbackRate).toBe(1);
    });
  });

  /** What the rate is once anything the player would do about it has had its time. */
  const settled = async (video: HTMLVideoElement) => {
    await new Promise((r) => setTimeout(r, 50));
    return video.playbackRate;
  };

  it("leaves a faster speed alone behind live, where it catches up", async () => {
    expect(await settled(liveAt(100, 1.5))).toBe(1.5);
  });

  it("leaves a slower speed alone at the live edge", async () => {
    expect(await settled(liveAt(149.5, 0.75))).toBe(0.75);
  });
});
