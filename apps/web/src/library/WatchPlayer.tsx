import type { LibraryItem, PlaybackSession, Quality } from "@uroboros/contract";
import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";

import { PlaybackStats } from "./PlaybackStats";
import { PlayerPlaceholder, usePlayerBleed } from "./playerFrame";
import { canPlayOriginal, capabilities, hasNativeHls } from "./playable";
import type { PlayerProps } from "./Player";
import { PlayerSettings } from "./PlayerSettings";
import { qualityChoices } from "./quality";
import { SessionPlayer } from "./SessionPlayer";

const Player = lazy(() => import("./Player").then((m) => ({ default: m.Player })));

export { PlayerPlaceholder };

type Shared = Omit<
  PlayerProps,
  "src" | "hls" | "title" | "chapters" | "sponsorSegments" | "sponsorHighlight" | "subtitles"
>;

/** What the watch player needs of a video: a library item, or a public link's item. */
export type PlayableItem = Pick<
  LibraryItem,
  | "title"
  | "chapters"
  | "sponsorSegments"
  | "sponsorHighlight"
  | "subtitles"
  | "streamUrl"
  | "scrubUrl"
  | "container"
  | "videoCodec"
  | "videoCodecs"
  | "audioCodecs"
  | "width"
  | "height"
  | "duration"
  | "qualities"
  | "playbackUrl"
  | "thumbnailUrl"
> & {
  /** The file's size, for the Stats panel's bitrate; a public link's item has none. */
  sizeBytes?: number;
};

interface Choice {
  quality: Quality;
  /** The original failed to play here (despite the browser's word): sessions transcode it. */
  broken: boolean;
  /** Where the player (re)starts. */
  start: number;
  /** The version playing, by its file's URL (docs/library.md "Versions"). */
  version: string;
  /** Whether it plays at once: not when the version changed under a paused video. */
  play: boolean;
}

/**
 * The watch page's player (docs/transcoding.md): the original file when this browser plays it,
 * otherwise, or at a quality picked in the player's settings menu, a playback session from where
 * the viewer is. The settings menu's Stats row shows a panel over the picture that says how it
 * plays (PlaybackStats).
 */
export function WatchPlayer({
  item,
  title,
  ...shared
}: Shared & {
  item: PlayableItem;
  /** What the player calls it in place of the video's title (a saved clip's own name). */
  title?: string;
}) {
  const bleed = usePlayerBleed();
  const direct = useMemo(() => canPlayOriginal(item), [item]);
  const caps = useMemo(() => capabilities(item), [item]);
  const native = useMemo(() => hasNativeHls(), []);
  const position = useRef(shared.start);
  const element = useRef<HTMLVideoElement | null>(null);
  const [choice, setChoice] = useState<Choice>({
    quality: "original",
    broken: false,
    start: shared.start,
    version: item.streamUrl,
    play: true,
  });
  // Another version picked, the one playing deleted, or a refetch landed: it goes on from where
  // the viewer is, paused if they had paused, in a session of its own when one plays (adjusted
  // during render, React's pattern for state that answers to a prop).
  if (choice.version !== item.streamUrl) {
    const video = element.current;
    setChoice((c) => ({
      ...c,
      // A rung this version doesn't offer would transcode it for nothing, with none checked.
      quality: item.qualities.some((q) => q === c.quality) ? c.quality : "original",
      version: item.streamUrl,
      broken: false,
      start: position.current,
      // Nothing loaded yet (a change while the last one loads): the element can't say, so what
      // that change decided still holds.
      play: video === null || video.readyState === 0 ? c.play : !video.paused,
    }));
  }
  const [session, setSession] = useState<PlaybackSession | null>(null);
  const [stats, setStats] = useState(false);
  const { onTime, onVideo } = shared;
  const seeVideo = useCallback(
    (video: HTMLVideoElement | null) => {
      element.current = video;
      onVideo?.(video);
    },
    [onVideo],
  );
  const track = useCallback(
    (at: number, duration: number) => {
      // A new source on the same element says 0 of an unknown length until it loads: not a place.
      if (at > 0 || duration > 0) position.current = at;
      onTime(at, duration);
    },
    [onTime],
  );
  const where = useCallback(() => position.current, []);
  const viaSession = choice.quality !== "original" || choice.broken || !direct;
  const settings = (
    <PlayerSettings
      quality={
        item.qualities.length === 0
          ? null
          : {
              value: choice.quality,
              options: qualityChoices(item),
              onChange: (q) => {
                setChoice((c) => ({
                  ...c,
                  quality: q as Quality,
                  start: position.current,
                  play: true,
                }));
              },
            }
      }
      stats={stats}
      onStats={() => {
        setStats((on) => !on);
      }}
    />
  );
  const overlay = stats ? (
    <PlaybackStats
      item={item}
      session={viaSession ? session : null}
      onClose={() => {
        setStats(false);
      }}
    />
  ) : undefined;
  const props = {
    ...shared,
    autoPlay: shared.autoPlay && choice.play,
    onVideo: seeVideo,
    onTime: track,
    title: title ?? item.title,
    chapters: item.chapters,
    sponsorSegments: item.sponsorSegments,
    sponsorHighlight: item.sponsorHighlight,
    subtitles: item.subtitles,
    scrubUrl: item.scrubUrl,
    settings,
    overlay,
    // A file with sound alone shows its thumbnail where the picture would be.
    ...(item.videoCodec === null ? { audio: { thumbnailUrl: item.thumbnailUrl } } : {}),
  };
  const player = viaSession ? (
    <SessionPlayer
      key={`${choice.version} ${choice.quality} ${String(choice.broken)} ${String(choice.start)}`}
      {...props}
      playbackUrl={item.playbackUrl}
      native={native}
      position={where}
      onSession={setSession}
      request={{
        quality: choice.quality,
        start: choice.start,
        copyVideo: caps.copyVideo && !choice.broken,
        copyAudio: caps.copyAudio,
      }}
    />
  ) : (
    <Suspense fallback={<div className="aspect-video w-full bg-raised md:rounded-[0.75rem]" />}>
      <Player
        {...props}
        src={item.streamUrl}
        start={choice.start}
        onError={() => {
          setChoice((c) => ({
            ...c,
            broken: true,
            start: position.current,
            // Paused as its version changed, and not played since: it stays paused.
            play: c.play || element.current?.paused === false,
          }));
        }}
      />
    </Suspense>
  );
  return <div className={bleed}>{player}</div>;
}
