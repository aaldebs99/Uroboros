import type { PlayingClaimBody } from "@uroboros/contract";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { PlaybackContext } from "./context";
import type { Place } from "./reporter";

/** What a player tells of its playback: its video element, and where on the timeline it is. */
export interface PlaybackEvents {
  onVideo: (video: HTMLVideoElement | null) => void;
  onTime: (position: number, duration: number | null) => void;
  onPause: (position: number, duration: number | null) => void;
  onEnded: () => void;
}

/**
 * Follows a player for the mini player's display and for the person's other devices: what it
 * plays (`source`, called `title`), from `start`. The position is the whole video's, whatever the
 * element's own clock says; a live stream has none (`live`). Does nothing outside the shell.
 */
export function usePlaybackEvents({
  source,
  title,
  start,
  live = false,
}: {
  source: PlayingClaimBody["source"];
  title: string | null;
  start: number;
  live?: boolean;
}): PlaybackEvents {
  const playback = useContext(PlaybackContext);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const place = useRef<Place>({ position: live ? 0 : start, duration: null });
  const [kind, id] = source.kind === "item" ? ["item", source.entryId] : ["stream", source.viewId];
  const claimed = useMemo<PlayingClaimBody["source"]>(
    () => (kind === "item" ? { kind, entryId: id } : { kind: "stream", viewId: id }),
    [kind, id],
  );
  useEffect(() => {
    playback?.status.set({ title });
  }, [playback, title]);
  useEffect(() => {
    if (playback === null || video === null) return;
    const started = () => {
      playback.status.set({ paused: false });
      playback.reporter.start(claimed, place.current);
    };
    const paused = () => {
      playback.status.set({ paused: true });
    };
    video.addEventListener("play", started);
    video.addEventListener("pause", paused);
    if (!video.paused) started();
    return () => {
      video.removeEventListener("play", started);
      video.removeEventListener("pause", paused);
    };
  }, [playback, video, claimed]);
  const at = useCallback(
    (position: number, duration: number | null): Place => {
      const known = duration !== null && Number.isFinite(duration) && duration > 0;
      place.current = live
        ? { position: 0, duration: null }
        : { position: Math.max(0, position), duration: known ? duration : null };
      playback?.status.set(place.current);
      return place.current;
    },
    [playback, live],
  );
  return useMemo(
    () => ({
      onVideo: setVideo,
      onTime: (position, duration) => {
        const now = at(position, duration);
        playback?.reporter.time(now);
      },
      onPause: (position, duration) => {
        const now = at(position, duration);
        playback?.reporter.pause(now);
      },
      onEnded: () => {
        playback?.reporter.clear();
      },
    }),
    [playback, at],
  );
}

/** A player's video element, which `events` hears of too. */
export function useHeardVideo(events: PlaybackEvents | undefined) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const heard = events?.onVideo;
  const onVideo = useCallback(
    (v: HTMLVideoElement | null) => {
      setVideo(v);
      heard?.(v);
    },
    [heard],
  );
  return [video, onVideo] as const;
}
