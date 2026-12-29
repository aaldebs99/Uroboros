import type { LibraryItem } from "@uroboros/contract";
import { useNavigate } from "@tanstack/react-router";
import { useContext, useEffect, useRef } from "react";

import { ApiError } from "@/api/client";
import { reportProgress, useItem } from "@/api/library";
import { useSponsorColors } from "@/api/preferences";
import { nextInQueue, useQueue } from "@/library/UpNext";
import { useProgressReporter } from "@/library/useProgressReporter";
import { type SavedClipView, useSavedClipView } from "@/library/useSavedClipView";
import { PlayerPlaceholder, WatchPlayer } from "@/library/WatchPlayer";

import { type PageProps, PlaybackContext } from "./context";
import type { ItemSource } from "./source";
import { usePlaybackEvents } from "./usePlaybackEvents";

/**
 * Where the player starts: a saved clip at its start, a link (a search match's moment) at `?t=`,
 * otherwise where the person left off, unless they watched it all.
 */
function startFor(viewing: SavedClipView, startAt: number | null, it: LibraryItem): number {
  if (viewing.range !== null) return viewing.range.start;
  if (startAt !== null) return startAt;
  return it.progress !== null && !it.progress.watched ? it.progress.position : 0;
}

/**
 * What the player gets of the page's clips: a saved clip on its own is the player's whole timeline
 * (its window, called by its own name), with nothing to pick; otherwise the clip picked and the
 * range a link opened the video at, while its page shows it.
 */
function clipProps(viewing: SavedClipView, page: PageProps | null) {
  if (viewing.range === null) return { clip: page?.clip, range: page?.range ?? null };
  return {
    clipWindow: viewing.range,
    clip: undefined,
    range: null,
    ...(viewing.clip?.name == null ? {} : { title: viewing.clip.name }),
  };
}

/**
 * A library video's player with everything that goes on wherever it shows, on its page or in the
 * mini player: resuming, watch progress, and a playlist moving on to its next video.
 */
export function ItemPlayback({ source, page }: { source: ItemSource; page: PageProps | null }) {
  const { entryId, savedClipId } = source;
  const playback = useContext(PlaybackContext);
  const item = useItem(entryId);
  const viewing = useSavedClipView(entryId, savedClipId);
  // One that fails on the way (a replica restarting, the network away) leaves it playing.
  const gone =
    item.isError &&
    (item.data === undefined || (item.error instanceof ApiError && item.error.status === 404));
  useEffect(() => {
    if (gone) playback?.finished();
  }, [gone, playback]);
  if (item.data === undefined || viewing.pending) return <PlayerPlaceholder />;
  return <Playing key={viewing.key} {...{ source, page, viewing }} item={item.data} />;
}

function Playing({
  source,
  page,
  viewing,
  item,
}: {
  source: ItemSource;
  page: PageProps | null;
  viewing: SavedClipView;
  item: LibraryItem;
}) {
  const { entryId } = source;
  const playback = useContext(PlaybackContext);
  const navigate = useNavigate();
  const colors = useSponsorColors();
  const queue = useQueue(source.queue);
  const start = startFor(viewing, source.startAt, item);
  const reporter = useProgressReporter((position, duration) =>
    reportProgress(entryId, position, duration),
  );
  const events = usePlaybackEvents({
    source: { kind: "item", entryId },
    title: viewing.clip?.name ?? item.title,
    start,
  });
  // Closed or replaced while the queue's next page loads: nothing follows it.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // In a queue, the end of a video moves on to the next one, on its own page or in the mini player.
  const onEnded = (position: number, duration: number) => {
    reporter.onEnded(position, duration);
    events.onEnded();
    if (queue === null) {
      playback?.finished();
      return;
    }
    void nextInQueue(queue, entryId).then((next) => {
      if (!mounted.current) return;
      if (next === null) playback?.finished();
      else if (playback === null || playback.onPage()) {
        void navigate({ to: "/library/$entryId", params: { entryId: next }, search: queue.search });
      } else {
        playback.play({ ...source, entryId: next, startAt: null, savedClipId: null });
      }
    });
  };
  return (
    <WatchPlayer
      item={item}
      {...clipProps(viewing, page)}
      start={start}
      autoPlay
      seek={page?.seek ?? null}
      sponsorColors={colors}
      onVideo={events.onVideo}
      onTime={(position, duration) => {
        page?.onTime?.(position, duration);
        reporter.onTime(position, duration);
        events.onTime(position, duration);
      }}
      onPause={(position, duration) => {
        reporter.onPause(position, duration);
        events.onPause(position, duration);
      }}
      onEnded={onEnded}
    />
  );
}
