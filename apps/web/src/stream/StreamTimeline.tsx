import type { KeyboardEvent, MouseEvent } from "react";

import { formatDuration } from "@/downloads/format";

/** How far the arrow keys step, in seconds. */
const STEP = 5;

/**
 * A video on demand's whole length (docs/streams.md), drawn under its player: what has been pulled
 * is shaded, and the playhead sits where playback is. A spot inside what is pulled seeks there; any
 * other spot jumps, and the server starts the pull again where it lands.
 */
export function StreamTimeline(p: {
  duration: number;
  pulled: { startS: number; endS: number } | null;
  position: number;
  onSeek: (at: number) => void;
  onJump: (at: number) => void;
}) {
  const pct = (s: number) =>
    `${String((Math.min(Math.max(s, 0), p.duration) / p.duration) * 100)}%`;
  const go = (at: number) => {
    const t = Math.min(Math.max(at, 0), p.duration);
    const inside = p.pulled !== null && t >= p.pulled.startS && t <= p.pulled.endS;
    (inside ? p.onSeek : p.onJump)(t);
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    go(Math.round(((e.clientX - box.left) / box.width) * p.duration * 10) / 10);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const to: Record<string, number> = {
      ArrowRight: p.position + STEP,
      ArrowLeft: p.position - STEP,
      Home: 0,
    };
    const at = to[e.key];
    if (at === undefined) return;
    e.preventDefault();
    go(at);
  };
  return (
    <div className="grid gap-1.5">
      <div
        role="slider"
        tabIndex={0}
        aria-label="Position"
        aria-valuemin={0}
        aria-valuemax={p.duration}
        aria-valuenow={Math.round(p.position)}
        aria-valuetext={`${formatDuration(p.position)} of ${formatDuration(p.duration)}`}
        className="group flex h-11 cursor-pointer items-center focus-visible:outline-none"
        onClick={onClick}
        onKeyDown={onKeyDown}
      >
        {/* The bar is thin; the slider around it is a finger's height (44px). */}
        <div
          data-testid="track"
          className="relative h-2 w-full rounded-full bg-raised group-focus-visible:ring-[0.1875rem] group-focus-visible:ring-ring/45"
        >
          {p.pulled === null ? null : (
            <div
              data-testid="pulled"
              className="absolute inset-y-0 rounded-full bg-muted-foreground/40"
              style={{ left: pct(p.pulled.startS), width: pct(p.pulled.endS - p.pulled.startS) }}
            />
          )}
          <div
            className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary"
            style={{ left: pct(p.position) }}
          />
        </div>
      </div>
      <p className="text-sm text-muted-foreground tabular-nums">
        {formatDuration(p.position)} / {formatDuration(p.duration)}
      </p>
    </div>
  );
}
