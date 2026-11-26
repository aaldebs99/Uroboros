import { Slider } from "@videojs/react";
import { usePlayer } from "@videojs/react/video";
import { useRef, useState } from "react";

import { formatDuration } from "@/downloads/format";

/** The arrow keys step 5 s, Page Up and Down a minute. */
const STEP = 5;
const LARGE_STEP = 60;

type Pulled = { startS: number; endS: number } | null;

/** A spot on the video's timeline, kept within it: a seek inside what is pulled, else a jump. */
export function seekOrJump(
  at: number,
  duration: number,
  pulled: Pulled,
): { seek: number } | { jump: number } {
  const t = Math.min(Math.max(at, 0), duration);
  return pulled !== null && t >= pulled.startS && t <= pulled.endS ? { seek: t } : { jump: t };
}

/** A share of the video's length, as a CSS percentage. */
const share = (s: number, duration: number) =>
  `${String((Math.min(Math.max(s, 0), duration) / duration) * 100)}%`;

/**
 * A video on demand's timeline (docs/streams.md), in the video skin's timeline slot in place of its
 * time slider, which knows only the period's playlist: the video's whole length, what has been
 * pulled shaded. Dragging shows where it would land, and letting go there seeks inside what is
 * pulled or jumps anywhere else, the server starting the pull again where it lands.
 */
export function StreamTimeline(p: {
  duration: number;
  pulled: Pulled;
  position: number;
  onSeek: (at: number) => void;
  onJump: (at: number) => void;
}) {
  const store = usePlayer();
  const [dragged, setDragged] = useState<number | null>(null);
  const unlock = useRef<(() => void) | null>(null);
  // Nothing to draw on until the video has a length.
  if (p.duration <= 0) return null;
  return (
    <Slider.Root
      className="media-slider uro-stream-slider"
      label="Position"
      min={0}
      max={p.duration}
      step={STEP}
      largeStep={LARGE_STEP}
      value={dragged ?? Math.min(p.position, p.duration)}
      onValueChange={setDragged}
      onValueCommit={(at) => {
        setDragged(null);
        const to = seekOrJump(at, p.duration, p.pulled);
        if ("seek" in to) p.onSeek(to.seek);
        else p.onJump(to.jump);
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
        {p.pulled === null ? null : (
          <div
            className="uro-stream-pulled"
            style={{
              left: share(p.pulled.startS, p.duration),
              width: share(p.pulled.endS - p.pulled.startS, p.duration),
            }}
          />
        )}
        <Slider.Fill className="media-slider-fill" />
      </Slider.Track>
      <Slider.Thumb className="media-slider-thumb" />
    </Slider.Root>
  );
}

/**
 * Where playback is in the whole video, in the video skin's timeline slot in place of its time,
 * dressed in its classes so it looks the same.
 */
export function StreamTime(p: { position: number; duration: number }) {
  return (
    <span className="media-time-group video-controls-time">
      <time className="tabular-nums">{formatDuration(p.position)}</time>
      <span className="media-time-separator" aria-hidden="true">
        /
      </span>
      <time className="media-time-duration-value">{formatDuration(p.duration)}</time>
    </span>
  );
}
