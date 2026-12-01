import { usePlayer } from "@videojs/react/live-video";
import { usePlayer as useVideoPlayer } from "@videojs/react/video";
import { useEffect } from "react";

import { formatDuration } from "@/downloads/format";
import type { SeekPolicy, SeekState } from "@/library/PlayerHotkeys";

import { StreamSlider } from "./streamSlider";

/**
 * Playback counts as live up to 5 s before where the player says live begins, or in the window's
 * last 10 s when it doesn't say: Video.js's Live button's own rule, so the bar and the button agree.
 */
const LIVE_SLACK = 5;
const LIVE_TAIL = 10;
/** The arrow keys step 10 s, Page Up and Down a minute. */
const STEP = 10;
const LARGE_STEP = 60;

/** The replay bar's span: the oldest and newest seconds kept, and where playback is. */
export interface LiveSpan {
  start: number;
  edge: number;
  at: number;
}

/**
 * The bar's span from the player's seekable ranges: from the oldest second the window keeps to the
 * newest (where the Live button goes), playback at that edge, the bar full, while it counts as
 * live. `liveEdgeStart` is where the player says live begins: a threshold some seconds behind the
 * edge, not the edge. Null without ten seconds or more to scrub.
 */
export function liveSpan(
  seekable: readonly (readonly [number, number])[],
  liveEdgeStart: number,
  currentTime: number,
): LiveSpan | null {
  const first = seekable[0];
  const last = seekable.at(-1);
  if (first === undefined || last === undefined) return null;
  const [start, edge] = [first[0], last[1]];
  if (edge - start < LIVE_TAIL) return null;
  const live = Number.isFinite(liveEdgeStart) ? liveEdgeStart - LIVE_SLACK : edge - LIVE_TAIL;
  return { start, edge, at: currentTime >= live ? edge : Math.max(start, currentTime) };
}

/** Within this many seconds of where live plays, a seek goes live. */
export const LIVE_SNAP = 1;

/**
 * Where a seek to `at` plays from, a drag let go or a key: where live plays when it lands within a
 * second of it or past it, else where it was asked, kept within the window. Live is where the Live
 * button goes: where live begins (the player's target behind the newest part), or the newest second
 * when the player doesn't say. The newest second itself leaves nothing buffered: at low latency
 * playback would stall at once.
 */
export function liveTarget(
  at: number,
  span: { start: number; edge: number },
  liveEdgeStart: number,
): number {
  const live = Number.isFinite(liveEdgeStart) ? liveEdgeStart : span.edge;
  return at >= live - LIVE_SNAP ? live : Math.max(span.start, at);
}

/** A spot on the replay bar as its preview says it: how far behind live, or Live within a second. */
export function replayLabel(at: number, edge: number): string {
  return edge - at < LIVE_SNAP ? "Live" : `−${formatDuration(edge - at)}`;
}

/** The replay window: the oldest and newest seconds kept; null before anything is. */
function windowOf(state: SeekState): { start: number; edge: number } | null {
  const first = state.seekable[0];
  const last = state.seekable.at(-1);
  return first === undefined || last === undefined ? null : { start: first[0], edge: last[1] };
}

/**
 * How a live stream's keys seek (library/PlayerHotkeys.tsx): within the replay window, landing
 * where live plays from within a second of it or past it (`liveTarget`, as the replay bar does), so
 * End goes live and Home to the oldest second kept.
 */
export const liveSeeks: SeekPolicy = {
  span: ({ state }) => {
    const w = windowOf(state);
    return w === null ? null : { min: w.start, max: w.edge, at: state.currentTime };
  },
  seek: (at, store) => {
    const w = windowOf(store.state);
    if (w !== null) void store.seek(liveTarget(at, w, store.state.liveEdgeStart ?? Number.NaN));
  },
};

/**
 * Speed on a live stream (the video skin's Speed submenu): faster than 1× catches up through the
 * replay, but at the live edge there is nothing ahead to play faster, so a faster speed goes back
 * to 1× once playback reaches where live plays (within a second of it, as a seek goes live).
 * Renders nothing; it sits inside the player (LivePlayer's overlay).
 */
export function LiveSpeed() {
  const store = useVideoPlayer();
  const rate = useVideoPlayer((s) => s.playbackRate);
  const currentTime = useVideoPlayer((s) => s.currentTime);
  const seekable = useVideoPlayer((s) => s.seekable);
  const liveEdgeStart = usePlayer((s) => s.liveEdgeStart);
  useEffect(() => {
    const w = windowOf({ currentTime, duration: 0, seekable });
    if (rate <= 1 || w === null) return;
    const live = Number.isFinite(liveEdgeStart) ? liveEdgeStart : w.edge;
    if (currentTime >= live - LIVE_SNAP) store.setPlaybackRate(1);
  }, [rate, currentTime, seekable, liveEdgeStart, store]);
  return null;
}

/**
 * How far behind live playback is, in the video skin's time slot where a video's time sits (its
 * classes, so it looks the same): nothing at live, where the Live button says so.
 */
export function LiveTime() {
  const seekable = usePlayer((s) => s.seekable);
  const liveEdgeStart = usePlayer((s) => s.liveEdgeStart);
  const currentTime = usePlayer((s) => s.currentTime);
  const span = liveSpan(seekable, liveEdgeStart, currentTime);
  if (span === null || span.edge - span.at < 1) return null;
  return (
    <span className="media-time-group video-controls-time">
      <time className="tabular-nums">−{formatDuration(span.edge - span.at)}</time>
    </span>
  );
}

/**
 * A live stream's replay bar (docs/streams.md), in the video skin's timeline slot in place of its
 * time slider: the whole bar is what the replay window keeps, full at the live edge, since a live
 * stream has no length to show. Dragging moves back within the window, seeking where it is let go
 * (to where live plays within a second of it or past it, `liveTarget`); behind live, the time slot
 * says how far (`LiveTime`). The Live button goes back to live.
 */
export function LiveTimeline() {
  const seekable = usePlayer((s) => s.seekable);
  const liveEdgeStart = usePlayer((s) => s.liveEdgeStart);
  const currentTime = usePlayer((s) => s.currentTime);
  const store = usePlayer();
  const span = liveSpan(seekable, liveEdgeStart, currentTime);
  if (span === null) return null;
  return (
    <StreamSlider
      label="Replay"
      min={span.start}
      max={span.edge}
      step={STEP}
      largeStep={LARGE_STEP}
      value={span.at}
      onCommit={(at) => {
        void store.seek(liveTarget(at, span, liveEdgeStart));
      }}
      format={(at) => replayLabel(at, span.edge)}
      lock={() => store.requestControlsLock()}
    />
  );
}
