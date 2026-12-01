import { Slider } from "@videojs/react";
import { type ReactNode, useRef, useState } from "react";

/**
 * A stream's own timeline in the skin timeline's look and behavior (player.css `.uro-stream-slider`),
 * in the video skin's timeline slot: a live stream's replay bar (LiveTimeline) and a video on
 * demand's (StreamTimeline). Dragging shows where it would land and seeks only when let go; the
 * controls stay up while a drag lasts (`lock`, the store's `requestControlsLock`); and hovering
 * shows what the pointer is over (`format`), as a video's timeline shows the time there.
 * `children` draw on the track, under what has played (a video on demand's pulled band).
 */
export function StreamSlider(p: {
  label: string;
  min: number;
  max: number;
  step: number;
  largeStep: number;
  value: number;
  onCommit: (at: number) => void;
  format: (at: number) => string;
  lock: () => () => void;
  children?: ReactNode;
}) {
  const [dragged, setDragged] = useState<number | null>(null);
  const unlock = useRef<(() => void) | null>(null);
  return (
    <Slider.Root
      className="media-slider uro-stream-slider"
      label={p.label}
      min={p.min}
      max={p.max}
      step={p.step}
      largeStep={p.largeStep}
      value={dragged ?? p.value}
      onValueChange={setDragged}
      onValueCommit={(at) => {
        setDragged(null);
        p.onCommit(at);
      }}
      onDragStart={() => {
        unlock.current = p.lock();
      }}
      onDragEnd={() => {
        unlock.current?.();
        unlock.current = null;
      }}
    >
      <Slider.Track className="media-slider-track">
        {p.children}
        <Slider.Fill className="media-slider-fill" />
      </Slider.Track>
      <Slider.Thumb className="media-slider-thumb" />
      <Slider.Preview className="media-slider-preview" overflow="clamp">
        <div className="media-slider-preview-content media-time-slider-preview-content">
          <Slider.Value className="media-time-slider-value" type="pointer" format={p.format} />
        </div>
      </Slider.Preview>
    </Slider.Root>
  );
}
