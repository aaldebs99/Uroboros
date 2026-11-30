import type { StreamView } from "@uroboros/contract";
import { useState } from "react";

import { Player } from "@/library/Player";

import { StreamTime, StreamTimeline } from "./StreamTimeline";

const NONE: [] = [];
const nothing = () => undefined;

/**
 * A video on demand (docs/streams.md): its current period played as HLS by the library's player,
 * with the video's whole length and time in its controls in place of the skin's own. The player
 * knows only the period's playlist, whose first part may start anywhere on the video's timeline,
 * so its time is mapped onto the video's through the period's start; a spot outside what is
 * pulled jumps (`onJump`). A jump's period plays from the spot asked for: its first part starts at
 * the keyframe before, whose seconds of video have no sound.
 */
export function OnDemandPlayer(p: {
  view: StreamView;
  native: boolean;
  onJump: (at: number) => void;
}) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const start = p.view.period?.startS ?? 0;
  const from = p.view.period?.fromS ?? start;
  const [position, setPosition] = useState(from);
  const [seek, setSeek] = useState<{ time: number } | null>(null);
  /** The video's time of the player's 0: the period's start, less where its playlist begins. */
  const offset = () => {
    return start - (video !== null && video.seekable.length > 0 ? video.seekable.start(0) : 0);
  };
  const duration = p.view.duration ?? Math.max(position, p.view.pulled?.endS ?? 0);
  return (
    <Player
      onVideo={setVideo}
      src={`${p.view.masterUrl ?? ""}?p=${String(p.view.period?.n ?? 0)}`}
      hls={{ native: p.native }}
      title={p.view.title ?? p.view.url}
      start={from - start}
      autoPlay
      seek={seek}
      chapters={NONE}
      subtitles={NONE}
      onTime={(at) => {
        setPosition(offset() + at);
      }}
      onPause={nothing}
      onEnded={nothing}
      timeline={{
        slider: (
          <StreamTimeline
            duration={duration}
            pulled={p.view.pulled}
            position={position}
            onSeek={(at) => {
              setSeek({ time: at - offset() });
            }}
            onJump={p.onJump}
          />
        ),
        time: <StreamTime position={position} duration={duration} />,
      }}
    />
  );
}
