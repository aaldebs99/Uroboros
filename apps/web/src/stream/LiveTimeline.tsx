import { Slider } from "@videojs/react";
import { usePlayer } from "@videojs/react/live-video";
import { useRef, useState } from "react";

import { formatDuration } from "@/downloads/format";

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

/**
 * A live stream's replay bar (docs/streams.md), in the live skin's timeline slot above its buttons:
 * the whole bar is what the replay window keeps, full at the live edge, since a live stream has no
 * length to show. Dragging moves back within the window, seeking where it is let go (to where live
 * plays within a second of it or past it, `liveTarget`); behind live, its end says how far. The
 * skin's Live button goes back to live.
 */
export function LiveTimeline() {
  const seekable = usePlayer((s) => s.seekable);
  const liveEdgeStart = usePlayer((s) => s.liveEdgeStart);
  const currentTime = usePlayer((s) => s.currentTime);
  const store = usePlayer();
  const [dragged, setDragged] = useState<number | null>(null);
  const unlock = useRef<(() => void) | null>(null);
  const span = liveSpan(seekable, liveEdgeStart, currentTime);
  if (span === null) return null;
  const shown = dragged ?? span.at;
  const behind = span.edge - shown;
  return (
    <div className="uro-live-timeline">
      <Slider.Root
        className="media-slider uro-stream-slider"
        label="Replay"
        min={span.start}
        max={span.edge}
        step={STEP}
        largeStep={LARGE_STEP}
        value={shown}
        onValueChange={setDragged}
        onValueCommit={(at) => {
          setDragged(null);
          void store.seek(liveTarget(at, span, liveEdgeStart));
        }}
        // The controls stay up while a drag lasts, however long.
        onDragStart={() => {
          unlock.current = store.requestControlsLock();
        }}
        onDragEnd={() => {
          unlock.current?.();
          unlock.current = null;
        }}
      >
        <Slider.Track className="media-slider-track">
          <Slider.Fill className="media-slider-fill" />
        </Slider.Track>
        <Slider.Thumb className="media-slider-thumb" />
      </Slider.Root>
      {behind < 1 ? null : <span className="uro-live-behind">−{formatDuration(behind)}</span>}
    </div>
  );
}
