import type { StreamView } from "@uroboros/contract";
import { useState } from "react";

import { Player } from "@/library/Player";
import type { SeekPolicy } from "@/library/PlayerHotkeys";
import { type PlaybackEvents, useHeardVideo } from "@/playback/usePlaybackEvents";

import { type QualityMenu, qualityRows } from "./streamQualities";
import { type StatsToggle, streamStats } from "./StreamStats";
import { seekOrJump, StreamTime, StreamTimeline } from "./StreamTimeline";

const NONE: [] = [];

/**
 * A video on demand (docs/streams.md): its current period played as HLS by the library's player,
 * with the video's whole length and time in its controls in place of the skin's own. The player
 * knows only the period's playlist, whose first part may start anywhere on the video's timeline,
 * so its time is mapped onto the video's through the period's start; a spot outside what is
 * pulled jumps (`onJump`). A jump's period plays from the spot asked for, as its playlist says:
 * its first part starts at the keyframe before, whose seconds of video have no sound. The pull runs
 * far ahead, and hls.js reads a playlist with no end only once a part, so a pulled spot past the
 * player's copy loads its playlist again there rather than seeking (it would be held at the copy's
 * end). That reload, and a jump's period, are a new source in the same player and video element:
 * fullscreen, which is the player's, stays.
 * Its settings menu has the Quality submenu where the source offers more than one, a switch going
 * on from where it plays, and a Stats row, whose panel shows over the picture (`streamStats`). The
 * keys move on the whole video as its timeline does: inside what is pulled a seek (or that reload),
 * anywhere else a jump.
 */
export function OnDemandPlayer(p: {
  view: StreamView;
  native: boolean;
  onJump: (at: number) => void;
  stats: StatsToggle;
  quality: QualityMenu | null;
  /** Hears the playback (the mini player, the person's other devices), on the video's timeline. */
  events?: PlaybackEvents;
  /** It played to the video's end. */
  onFinished?: (() => void) | undefined;
}) {
  const { events } = p;
  const [video, onVideo] = useHeardVideo(events);
  const n = p.view.period?.n ?? 0;
  const start = p.view.period?.startS ?? 0;
  const from = p.view.period?.fromS ?? start;
  const [position, setPosition] = useState(from);
  const [seek, setSeek] = useState<{ time: number; pause: boolean } | null>(null);
  /** A reload of the player at a pulled spot its playlist didn't reach yet (`n` in its source). */
  const [reload, setReload] = useState<{ n: number; at: number } | null>(null);
  // A jump's period starts over in the same player: from its own spot, with no seek or reload left
  // from the last.
  const [period, setPeriod] = useState(n);
  if (period !== n) {
    setPeriod(n);
    setPosition(from);
    setSeek(null);
    setReload(null);
  }
  /** The video's time of the player's 0: the period's start, less where its playlist begins. */
  const offset = () => {
    return start - (video !== null && video.seekable.length > 0 ? video.seekable.start(0) : 0);
  };
  /** How far the player's playlist reaches, on the video's timeline. */
  const reach = () =>
    video !== null && video.seekable.length > 0
      ? offset() + video.seekable.end(video.seekable.length - 1)
      : Number.NEGATIVE_INFINITY;
  const duration = p.view.duration ?? Math.max(position, p.view.pulled?.endS ?? 0);
  /**
   * A pulled spot: a seek where the player's playlist reaches, else that reload. A paused video
   * stays paused, as a video's keys and timeline leave it (a frame step stays on its frame).
   */
  const onSeek = (at: number) => {
    if (at <= reach()) {
      setSeek({ time: at - offset(), pause: video?.paused === true });
      return;
    }
    setSeek(null);
    setReload((r) => ({ n: (r?.n ?? 0) + 1, at }));
  };
  const seekPolicy: SeekPolicy = {
    span: () => (duration > 0 ? { min: 0, max: duration, at: position } : null),
    seek: (at) => {
      const to = seekOrJump(at, duration, p.view.pulled);
      if ("seek" in to) onSeek(to.seek);
      else p.onJump(to.jump);
    },
  };
  const rows = qualityRows(p.quality, () => position);
  const { settings, overlay } = streamStats(p.view, p.stats, null, rows);
  return (
    <Player
      settings={settings}
      overlay={overlay}
      onVideo={onVideo}
      // The server reads neither: they make each period's source, and each reload's, a new one.
      src={`${p.view.masterUrl ?? ""}?p=${String(n)}${reload === null ? "" : `&r=${String(reload.n)}`}`}
      hls={{ native: p.native }}
      title={p.view.title ?? p.view.url}
      // Its playlist says where it starts (EXT-X-START), for hls.js and Safari alike (Video.js
      // patched to leave it there: patches/@videojs__hlsjs-video.patch); a reload starts where it
      // was asked to.
      start={reload === null ? 0 : reload.at - start}
      autoPlay
      seek={seek}
      chapters={NONE}
      subtitles={NONE}
      onTime={(at) => {
        setPosition(offset() + at);
        events?.onTime(offset() + at, p.view.duration);
      }}
      onPause={(at) => {
        events?.onPause(offset() + at, p.view.duration);
      }}
      onEnded={() => {
        events?.onEnded();
        p.onFinished?.();
      }}
      seekPolicy={seekPolicy}
      timeline={{
        slider: (
          <StreamTimeline
            duration={duration}
            pulled={p.view.pulled}
            position={position}
            onSeek={onSeek}
            onJump={p.onJump}
          />
        ),
        time: <StreamTime position={position} duration={duration} />,
      }}
    />
  );
}
