import type { StreamView } from "@uroboros/contract";
import { HlsJsVideo } from "@videojs/react/media/hlsjs-video";
import { useState } from "react";

import { Player } from "@/library/Player";

import { StreamTimeline } from "./StreamTimeline";

const NONE: [] = [];
const nothing = () => undefined;

/**
 * A video on demand (docs/streams.md): its current period played as HLS by the library's player,
 * with the video's whole length drawn under it. The player knows only the period's playlist, whose
 * first part may start anywhere on the video's timeline, so its time is mapped onto the video's
 * through the period's start; a spot outside what is pulled jumps (`onJump`).
 */
export function OnDemandPlayer(p: {
  view: StreamView;
  native: boolean;
  onJump: (at: number) => void;
}) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const start = p.view.period?.startS ?? 0;
  const [position, setPosition] = useState(start);
  const [seek, setSeek] = useState<{ time: number } | null>(null);
  /** The video's time of the player's 0: the period's start, less where its playlist begins. */
  const offset = () => {
    return start - (video !== null && video.seekable.length > 0 ? video.seekable.start(0) : 0);
  };
  return (
    <div className="grid gap-3">
      <Player
        onVideo={setVideo}
        src={`${p.view.masterUrl ?? ""}?p=${String(p.view.period?.n ?? 0)}`}
        hls={{ native: p.native, hlsJs: HlsJsVideo }}
        title={p.view.title ?? p.view.url}
        start={0}
        autoPlay
        seek={seek}
        chapters={NONE}
        subtitles={NONE}
        onTime={(at) => {
          setPosition(offset() + at);
        }}
        onPause={nothing}
        onEnded={nothing}
      />
      <StreamTimeline
        duration={p.view.duration ?? Math.max(position, p.view.pulled?.endS ?? 0)}
        pulled={p.view.pulled}
        position={position}
        onSeek={(at) => {
          setSeek({ time: at - offset() });
        }}
        onJump={p.onJump}
      />
    </div>
  );
}
