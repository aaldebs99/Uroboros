import type { StreamView } from "@uroboros/contract";
import { useCallback, useEffect, useRef, useState } from "react";

import { readLowLatency, storeLowLatency } from "@/lib/playerPrefs";
import { Player } from "@/library/Player";
import { type PlaybackEvents, useHeardVideo } from "@/playback/usePlaybackEvents";

import { LiveRefill } from "./liveRefill";
import { LiveSpeed, LiveTime, LiveTimeline, liveSeeks } from "./LiveTimeline";
import { type QualityMenu, qualityRows } from "./streamQualities";
import { type StatsToggle, streamStats } from "./StreamStats";

const NONE: [] = [];
const nothing = () => undefined;
/**
 * A player error reloads after this, once at a time, doubling with each failure in a row up to
 * ERROR_RELOAD_MAX_MS and from 2 s again once it plays, so a stream gone for good doesn't spin.
 */
const ERROR_RELOAD_MS = 2000;
const ERROR_RELOAD_MAX_MS = 30_000;

/**
 * What a live stream's player loads (docs/streams.md "Low latency"): its low-latency playlist
 * (`?latency=low`, its pieces listed as they come and a request held until the next) while the
 * viewer keeps it on, else the normal one. Apple's own player (Safari, iOS) gets its own
 * (`&player=native`), at least three part targets behind as Apple asks, which it plays at low
 * latency only over HTTP/2 or HTTP/3 (plain HTTP falls back to normal latency). hls.js doesn't
 * speed up to catch up (its default): it takes a playlist's age for the edge moving on, though a
 * source's segments come whole, so it would speed up just before the next arrives, when the least
 * is buffered.
 */
export function liveSource(masterUrl: string, o: { native: boolean; low: boolean }): string {
  if (!o.low) return masterUrl;
  return o.native ? `${masterUrl}?latency=low&player=native` : `${masterUrl}?latency=low`;
}

/**
 * A live stream (docs/streams.md), in the same player as a video (library/Player.tsx, `live`): the
 * video skin's controls, Speed and the keys included (a faster speed back to 1× at the live edge,
 * `LiveSpeed`), with the Live button just before the settings
 * button, which goes back to the edge, the replay bar in place of the time slider (`LiveTimeline`)
 * and how far behind live in place of the time (`LiveTime`). Its HLS plays natively on Safari and
 * iOS, through hls.js elsewhere, and starts at the live edge. A click on the picture doesn't pause
 * it: the play button and the keys (Space, `k`) do. The keys seek within the replay window, a seek
 * within a second of live going live (`liveSeeks`). Its settings menu has a Stats row, whose panel
 * shows over the picture (`streamStats`), and a Low latency row (on unless turned off, remembered
 * on this browser), which loads the other playlist at that delay; at low latency in hls.js a stream
 * that runs dry waits for a few seconds to be buffered, and one making no progress is reloaded
 * (`LiveRefill`; Apple's player paces its own), as is one whose player failed (after 2 s, doubling up to 30 s while it keeps
 * failing). Its Quality submenu, where the source offers more
 * than one, moves the view to the pull at another height: the player loads again on that pull
 * (`streamId`) once it has a part, at its live edge. Either reload swaps the video element alone
 * (`mediaKey`), inside the same player and container, so fullscreen (which is the container's), an
 * open menu and the Stats panel all stay as they were.
 */
export function LivePlayer(p: {
  view: StreamView;
  native: boolean;
  stats: StatsToggle;
  quality: QualityMenu | null;
  /** Hears the playback (the mini player, the person's other devices). */
  events?: PlaybackEvents;
  /** The broadcast is over, and its replay played to the end. */
  onFinished?: (() => void) | undefined;
}) {
  const { events } = p;
  const [video, onVideo] = useHeardVideo(events);
  const [low, setLow] = useState(readLowLatency);
  // Bumped to reload the player: no progress at all, or a failure.
  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => {
    setReloads((n) => n + 1);
  }, []);
  useEffect(() => {
    if (video === null || !low || p.native) return;
    return new LiveRefill(video, reload).start();
  }, [video, low, p.native, reload]);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (pending.current !== null) clearTimeout(pending.current);
    },
    [],
  );
  /** Failures in a row, since it last played. */
  const failures = useRef(0);
  useEffect(() => {
    if (video === null) return;
    const played = () => {
      failures.current = 0;
    };
    video.addEventListener("playing", played);
    return () => {
      video.removeEventListener("playing", played);
    };
  }, [video]);
  const onError = useCallback(() => {
    if (pending.current !== null) return;
    const wait = Math.min(ERROR_RELOAD_MS * 2 ** failures.current, ERROR_RELOAD_MAX_MS);
    failures.current += 1;
    pending.current = setTimeout(() => {
      pending.current = null;
      reload();
    }, wait);
  }, [reload]);
  const lowLatency = {
    on: low,
    onToggle: () => {
      storeLowLatency(!low);
      setLow(!low);
    },
  };
  const { settings, overlay } = streamStats(p.view, p.stats, lowLatency, qualityRows(p.quality));
  return (
    <Player
      live
      src={liveSource(p.view.masterUrl ?? "", { native: p.native, low })}
      hls={{ native: p.native }}
      mediaKey={`${p.view.streamId ?? ""}:${String(reloads)}`}
      title={p.view.title ?? p.view.url}
      start={0}
      autoPlay
      seek={null}
      chapters={NONE}
      subtitles={NONE}
      onTime={events?.onTime ?? nothing}
      onPause={events?.onPause ?? nothing}
      onEnded={() => {
        events?.onEnded();
        p.onFinished?.();
      }}
      settings={settings}
      overlay={
        <>
          {overlay}
          <LiveSpeed />
        </>
      }
      timeline={TIMELINE}
      seekPolicy={liveSeeks}
      onVideo={onVideo}
      onError={onError}
    />
  );
}

/** Stable: the replay bar and the time read the player themselves. */
const TIMELINE = { slider: <LiveTimeline />, time: <LiveTime /> };
