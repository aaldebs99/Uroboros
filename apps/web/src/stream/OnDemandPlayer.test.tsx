import type { StreamView } from "@uroboros/contract";
import { act, render, screen } from "@testing-library/react";
import { useEffect, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import type { PlayerProps } from "@/library/Player";

import { streamView } from "../test/streams";
import { OnDemandPlayer } from "./OnDemandPlayer";

/**
 * A video on demand's player (docs/streams.md "On demand: periods and jumps"): the library's player
 * on its current period's playlist, which starts at the period's first part.
 */

const seen = vi.hoisted(() => ({ props: null as PlayerProps | null, mounts: 0 }));
vi.mock("@/library/Player", () => ({
  Player: (p: PlayerProps) => {
    seen.props = p;
    useEffect(() => {
      seen.mounts++;
    }, []);
    return (
      <div data-testid="player" data-start={String(p.start)}>
        {p.timeline?.time}
      </div>
    );
  },
}));

const OFF = { on: false, set: () => undefined };

function renderPeriod(
  period: NonNullable<StreamView["period"]>,
  pulledTo = period.fromS + 30,
  stats = OFF,
) {
  seen.mounts = 0;
  const view = streamView({
    mode: "on_demand",
    duration: 3600,
    period,
    pulled: { startS: period.fromS, endS: pulledTo },
  });
  render(
    <OnDemandPlayer
      view={view}
      native={false}
      onJump={() => undefined}
      stats={stats}
      quality={null}
    />,
  );
  return screen.getByTestId("player");
}

/** What the timeline seeks to, as the page's own timeline would. */
function seekTo(at: number) {
  const slider = seen.props?.timeline?.slider as ReactElement<{ onSeek: (at: number) => void }>;
  act(() => {
    slider.props.onSeek(at);
  });
}

/** The player's video, its playlist reaching `end` seconds past its first part. */
function playerReaches(end: number, o: { paused?: boolean } = {}) {
  const ranges = { length: 1, start: () => 0, end: () => end };
  act(() => {
    seen.props?.onVideo?.({
      seekable: ranges,
      paused: o.paused ?? false,
    } as unknown as HTMLVideoElement);
  });
}

/** A key's seek to `at` on the whole video, through the player's seek policy (PlayerHotkeys). */
function keySeek(at: number) {
  const policy = seen.props?.seekPolicy;
  if (policy === undefined) throw new Error("no seek policy");
  const store = { state: { currentTime: 0, duration: 0, seekable: [] }, seek: () => undefined };
  act(() => {
    policy.seek(at, store);
  });
}

describe("OnDemandPlayer's keys", () => {
  it("move within the whole video, from where it plays on it", () => {
    renderPeriod({ n: 1, startS: 1797.73, fromS: 1800 }, 2400);
    const store = { state: { currentTime: 0, duration: 0, seekable: [] }, seek: () => undefined };
    expect(seen.props?.seekPolicy?.span(store)).toEqual({ min: 0, max: 3600, at: 1800 });
  });

  it("seek inside what is pulled, as the timeline does", () => {
    renderPeriod({ n: 1, startS: 1797.73, fromS: 1800 }, 2400);
    playerReaches(30);
    keySeek(1810);
    expect(seen.props?.seek?.time).toBeCloseTo(12.27, 6);
    expect(seen.props?.seek?.pause).toBe(false);
  });

  it("keep a paused video paused, as a video's keys do: a frame step stays on its frame", () => {
    renderPeriod({ n: 1, startS: 1797.73, fromS: 1800 }, 2400);
    playerReaches(30, { paused: true });
    keySeek(1810);
    expect(seen.props?.seek?.time).toBeCloseTo(12.27, 6);
    expect(seen.props?.seek?.pause).toBe(true);
  });

  it("reach past the player's copy, and jump past what is pulled", () => {
    const jumps: number[] = [];
    seen.mounts = 0;
    render(
      <OnDemandPlayer
        view={streamView({
          mode: "on_demand",
          duration: 3600,
          period: { n: 1, startS: 1797.73, fromS: 1800 },
          pulled: { startS: 1800, endS: 2400 },
        })}
        native={false}
        onJump={(at) => jumps.push(at)}
        stats={OFF}
        quality={null}
      />,
    );
    playerReaches(30);
    keySeek(2100);
    expect(seen.props?.src).toContain("&r=1");
    keySeek(3000);
    expect(jumps).toEqual([3000]);
  });
});

describe("OnDemandPlayer", () => {
  it("shows a jump's period from the spot asked for, where its playlist starts it", () => {
    // Its first part starts at the keyframe before, seconds of video with no audio.
    const player = renderPeriod({ n: 1, startS: 1797.73, fromS: 1800 });
    expect(player).toHaveTextContent("30:00");
    expect(player.dataset.start).toBe("0");
  });

  it("plays a video's first period from its start", () => {
    const player = renderPeriod({ n: 0, startS: 0, fromS: 0 });
    expect(player.dataset.start).toBe("0");
    expect(player).toHaveTextContent("0:00");
  });

  it("seeks within what its player's playlist reaches", () => {
    renderPeriod({ n: 1, startS: 1797.73, fromS: 1800 }, 2400);
    playerReaches(30);
    seekTo(1810);
    expect(seen.props?.seek?.time).toBeCloseTo(12.27, 6);
    expect(seen.mounts).toBe(1);
  });

  it("reloads its player at a pulled spot past what the player's playlist reaches", () => {
    // The pull runs far ahead, and hls.js reads a playlist with no end once a part: a seek past its
    // copy was held at its end.
    renderPeriod({ n: 1, startS: 1797.73, fromS: 1800 }, 2400);
    playerReaches(30);
    seekTo(1810);
    seekTo(2100);
    // A new source in the same player (a new one would leave fullscreen).
    expect(seen.mounts).toBe(1);
    expect(seen.props?.src).toBe(
      "/api/streams/0190a3f2-7c1e-7000-8000-0000000000d1/master.m3u8?p=1&r=1",
    );
    expect(Number(screen.getByTestId("player").dataset.start)).toBeCloseTo(302.27, 6);
    // Not the seek before it, which the new source would make again.
    expect(seen.props?.seek).toBeNull();
  });

  it("goes on to a jump's period in the same player, where its playlist starts it", () => {
    seen.mounts = 0;
    const view = (period: NonNullable<StreamView["period"]>) =>
      streamView({
        mode: "on_demand",
        duration: 3600,
        period,
        pulled: { startS: period.fromS, endS: 2400 },
      });
    const props = { native: false, onJump: () => undefined, stats: OFF, quality: null };
    const { rerender } = render(
      <OnDemandPlayer view={view({ n: 1, startS: 1797.73, fromS: 1800 })} {...props} />,
    );
    playerReaches(30);
    seekTo(2100);
    rerender(<OnDemandPlayer view={view({ n: 2, startS: 597.5, fromS: 600 })} {...props} />);
    expect(seen.mounts).toBe(1);
    expect(seen.props?.src).toBe(
      "/api/streams/0190a3f2-7c1e-7000-8000-0000000000d1/master.m3u8?p=2",
    );
    // The reload before it was the last period's: the new one starts where its playlist says.
    expect(screen.getByTestId("player").dataset.start).toBe("0");
    expect(seen.props?.seek).toBeNull();
    expect(screen.getByTestId("player")).toHaveTextContent("10:00");
  });

  it("has the source's qualities in its settings menu, a switch going on from where it plays", () => {
    const onSwitch = vi.fn();
    const options = [
      { value: "1080", label: "1080p60", videoCodecs: [] },
      { value: "720", label: "720p", videoCodecs: [] },
    ];
    const view = streamView({
      mode: "on_demand",
      duration: 3600,
      period: { n: 1, startS: 597.5, fromS: 600 },
      pulled: { startS: 600, endS: 630 },
    });
    render(
      <OnDemandPlayer
        view={view}
        native={false}
        onJump={() => undefined}
        stats={OFF}
        quality={{ value: "1080", options, onSwitch }}
      />,
    );
    const settings = seen.props?.settings as ReactElement<{
      quality: { value: string; options: unknown[]; onChange: (v: string) => void } | null;
    }>;
    expect(settings.props.quality?.value).toBe("1080");
    expect(settings.props.quality?.options).toEqual(options);
    act(() => {
      settings.props.quality?.onChange("720");
    });
    expect(onSwitch).toHaveBeenCalledWith(options[1], 600);
  });

  it("has a Stats row in its settings menu, and the panel over the picture while it is on", () => {
    const set = vi.fn();
    renderPeriod({ n: 0, startS: 0, fromS: 0 }, 30, { on: false, set });
    const row = seen.props?.settings as ReactElement<{ stats: boolean; onStats: () => void }>;
    expect(row.props.stats).toBe(false);
    row.props.onStats();
    expect(set).toHaveBeenCalledWith(true);
    expect(seen.props?.overlay).toBeNull();
  });

  it("shows how the stream plays and its parts' downloads in the Stats panel", () => {
    renderPeriod({ n: 0, startS: 0, fromS: 0 }, 30, { on: true, set: () => undefined });
    const panel = seen.props?.overlay as ReactElement<{ playback: string; segments: string }>;
    expect(panel.props.playback).toBe("Video on demand · 1080p");
    expect(panel.props.segments).toBe("/api/streams/0190a3f2-7c1e-7000-8000-0000000000d1");
  });
});

describe("OnDemandPlayer's events", () => {
  it("say where it is on the whole video, not in its period, and that it ended", () => {
    const events = { onVideo: vi.fn(), onTime: vi.fn(), onPause: vi.fn(), onEnded: vi.fn() };
    const onFinished = vi.fn();
    const view = streamView({
      mode: "on_demand",
      duration: 3600,
      period: { n: 1, startS: 1797.73, fromS: 1800 },
      pulled: { startS: 1800, endS: 2400 },
    });
    render(
      <OnDemandPlayer
        view={view}
        native={false}
        onJump={() => undefined}
        stats={OFF}
        quality={null}
        events={events}
        onFinished={onFinished}
      />,
    );
    playerReaches(30);
    act(() => {
      seen.props?.onTime(12.27, 30);
      seen.props?.onPause(12.27, 30);
      seen.props?.onEnded(30, 30);
    });
    expect(events.onTime).toHaveBeenCalledWith(expect.closeTo(1810, 6), 3600);
    expect(events.onPause).toHaveBeenCalledWith(expect.closeTo(1810, 6), 3600);
    expect(events.onEnded).toHaveBeenCalledOnce();
    expect(onFinished).toHaveBeenCalledOnce();
  });
});
