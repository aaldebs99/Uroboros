import type { LibraryEntry, LibraryPageEntry, SearchStill } from "@uroboros/contract";
import { Link } from "@tanstack/react-router";
import { Film } from "lucide-react";

import { Avatar } from "@/components/Avatar";
import { cn } from "@/lib/utils";
import { SelectableRow } from "@/components/ui/selectable-row";
import { formatBytes, formatDuration } from "@/downloads/format";

import { EntryMenu } from "./EntryMenu";
import { MatchLine, MatchSnippet } from "./MatchLine";
import { listedHits, markedIn, openingSearch, stillOf } from "./searchHits";
import { SPONSOR_LABEL_NAMES, SponsorLabel } from "./SponsorLabel";
import { StillPicture } from "./StillPicture";
import { PreviewSurface } from "./ThumbnailPreview";

const added = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

/** "added today", "added 3 days ago": days are close enough for a library. */
export function addedAgo(iso: string): string {
  const days = Math.round((new Date(iso).getTime() - Date.now()) / 86_400_000);
  return `added ${added.format(days, "day")}`;
}

/**
 * How much of a video was watched, as a bar's share: null until started, and for a video started
 * over (Mark as unwatched).
 */
function watchedShare({ progress }: LibraryEntry): number | null {
  if (progress === null || progress.duration <= 0) return null;
  if (progress.watched) return 1;
  return progress.position <= 0 ? null : Math.min(1, progress.position / progress.duration);
}

/** The bar along the thumbnail's bottom once a video is started. */
function WatchedBar({ entry }: { entry: LibraryEntry }) {
  const share = watchedShare(entry);
  if (share === null) return null;
  return (
    <span
      aria-hidden
      data-watched-bar
      className="absolute inset-x-0 bottom-0 h-1 bg-white/35 [[data-previewing]_&]:hidden"
    >
      <span className="block h-full bg-primary" style={{ width: `${String(share * 100)}%` }} />
    </span>
  );
}

/**
 * A video's 16:9 thumbnail with its duration badge, SponsorBlock's whole-video label in the top-left
 * corner (its icon alone under 13rem wide; none with `label` false, where a select box takes the
 * corner) and, once started, the watched bar. With `preview`, it plays the video's hover preview
 * while a mouse rests on it or after a press and hold (`ThumbnailPreview.tsx`), starting muted
 * whatever sound previews have when `quiet` (beside the player). The queue's and the playlist
 * editor's small rows leave it off, where a hover means picking. A search that found the video by
 * what it shows has that `still`, and its moment, in place of the thumbnail.
 */
export function VideoThumbnail({
  entry,
  className,
  preview = false,
  quiet = false,
  label = true,
  found = null,
}: {
  entry: LibraryEntry;
  className?: string;
  preview?: boolean;
  quiet?: boolean;
  label?: boolean;
  found?: { still: SearchStill; start: number } | null;
}) {
  return (
    <PreviewSurface
      entryId={preview && entry.hasVideo ? entry.id : null}
      quiet={quiet}
      className={cn("relative @container/thumb aspect-video overflow-hidden bg-raised", className)}
    >
      {found !== null ? (
        <StillPicture still={found.still} />
      ) : entry.thumbnailUrl === null ? (
        <Film className="absolute inset-0 m-auto size-8 text-muted-foreground" aria-hidden />
      ) : (
        <img src={entry.thumbnailUrl} alt="" loading="lazy" className="size-full object-cover" />
      )}
      {!label || entry.sponsorLabel === null ? null : (
        <SponsorLabel label={entry.sponsorLabel} className="absolute top-1.5 left-1.5" />
      )}
      {found === null ? null : (
        <span className="absolute bottom-1.5 left-1.5 @max-[13rem]/thumb:hidden rounded-[0.25rem] bg-overlay px-1 py-0.5 text-xs font-medium text-overlay-foreground tabular-nums">
          At {formatDuration(found.start)}
        </span>
      )}
      {entry.duration === null ? null : (
        <span className="absolute right-1.5 bottom-1.5 rounded-[0.25rem] bg-overlay px-1 py-0.5 text-xs font-medium text-overlay-foreground tabular-nums">
          {formatDuration(entry.duration)}
        </span>
      )}
      <WatchedBar entry={entry} />
    </PreviewSurface>
  );
}

/** The meta line: profile, size and when it was added (an upload has no profile to show). */
const metaLine = (entry: LibraryPageEntry) =>
  [entry.profileName, formatBytes(entry.sizeBytes), addedAgo(entry.addedAt)]
    .filter((part) => part !== null)
    .join(" · ");

/**
 * A tile in select mode (docs/library.md#editing-several-at-once): the whole tile is its checkbox's
 * label, the box on the thumbnail's corner, filled while picked; no link, ⋮ or hover preview.
 */
function SelectableTile({
  entry,
  select,
}: {
  entry: LibraryPageEntry;
  select: { checked: boolean; onChange: (on: boolean) => void };
}) {
  return (
    <SelectableRow
      select={{ ...select, label: `Select ${entry.title}` }}
      className="relative -m-1.5 grid gap-3 rounded-[0.75rem] p-1.5 hover:bg-raised max-md:gap-2.5"
      checkboxClassName="absolute top-3.5 left-3.5 z-10 size-7 rounded-[0.5rem] bg-overlay"
    >
      <VideoThumbnail entry={entry} className="rounded-[0.75rem]" label={false} />
      <div className="flex gap-3">
        <Avatar name={entry.channel} />
        <div className="min-w-0 flex-1">
          <p className={tileTitle}>{entry.title}</p>
          {entry.channel === null ? null : <p className={tileMeta}>{entry.channel}</p>}
          <p className={tileMeta}>{metaLine(entry)}</p>
        </div>
      </div>
    </SelectableRow>
  );
}

/**
 * A bare tile: the thumbnail, then the avatar, a two-line title, the meta line and ⋮ (`EntryMenu`).
 * With a search, the words it found are marked in the title and channel, every other place it
 * matched is a line of its own, and the tile opens at the strongest match's moment. In select mode
 * (`select`) it is a checkbox instead (`SelectableTile`).
 */
export function EntryTile({
  entry,
  onRemove,
  onEdit,
  onSaveToPlaylist,
  select,
}: {
  entry: LibraryPageEntry;
  onRemove: () => void;
  onEdit: () => void;
  onSaveToPlaylist: () => void;
  select?: { checked: boolean; onChange: (on: boolean) => void } | undefined;
}) {
  if (select !== undefined) return <SelectableTile entry={entry} select={select} />;
  const opening = openingSearch(entry);
  const title = markedIn(entry, "title");
  const channelHit = markedIn(entry, "channel");
  const channel = channelHit === undefined ? entry.channel : <MatchSnippet match={channelHit} />;
  return (
    // Beside a taller tile (more places a search matched), its details stay under its thumbnail.
    <li className="grid content-start gap-3 max-md:gap-2.5">
      {/* The thumbnail opens the video too. The title is the link keyboards and screen readers
          use, so this one stays out of the tab order and the accessibility tree. */}
      <Link
        to="/library/$entryId"
        params={{ entryId: entry.id }}
        {...opening}
        tabIndex={-1}
        aria-hidden
        className="block max-md:-mx-4"
      >
        <VideoThumbnail
          entry={entry}
          className="md:rounded-[0.75rem]"
          preview
          found={stillOf(entry)}
        />
      </Link>
      <div className="flex gap-3">
        <Avatar name={entry.channel} />
        <div className="min-w-0 flex-1">
          <Link
            to="/library/$entryId"
            params={{ entryId: entry.id }}
            {...opening}
            className={cn(
              tileTitle,
              "hover:underline focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none",
            )}
          >
            {title === undefined ? entry.title : <MatchSnippet match={title} />}
          </Link>
          {/* The thumbnail, and its label's badge, are hidden from screen readers: say it here. */}
          {entry.sponsorLabel === null ? null : (
            <span className="sr-only">
              SponsorBlock label: {SPONSOR_LABEL_NAMES[entry.sponsorLabel]}
            </span>
          )}
          {entry.channel === null ? null : entry.channelKey === null ? (
            <p className={tileMeta}>{channel}</p>
          ) : (
            <Link
              to="/library/channels/$channelKey"
              params={{ channelKey: entry.channelKey }}
              className={cn("block hover:text-foreground hover:underline", tileMeta)}
            >
              {channel}
            </Link>
          )}
          <p className={tileMeta}>{metaLine(entry)}</p>
          {listedHits(entry).map((hit) => (
            <MatchLine
              key={hit.in}
              entryId={entry.id}
              match={hit}
              className={cn("mt-1", tileMeta)}
            />
          ))}
        </div>
        <EntryMenu
          entry={entry}
          onRemove={onRemove}
          onEdit={onEdit}
          onSaveToPlaylist={onSaveToPlaylist}
          className="-mr-2"
        />
      </div>
    </li>
  );
}

/**
 * The tile grid: one column edge to edge on phones; from md up auto-filled columns of at least
 * 30rem, half again YouTube's (three across a 1920-pixel window beside the side navigation, two at
 * 1440, four at 2560), 1rem apart, rows 2.5rem apart.
 */
export const tileGrid =
  "grid gap-y-3.5 md:grid-cols-[repeat(auto-fill,minmax(min(30rem,100%),1fr))] md:gap-x-4 md:gap-y-10";

/** A tile's two-line title: YouTube's 16/22 at 500 from md up, the body's 14/20 on phones. */
export const tileTitle = "line-clamp-2 font-medium md:text-base/[1.375rem]";

/** A tile's channel and meta lines: muted, 14 from md up (YouTube's), 12 on phones. */
export const tileMeta = "text-xs text-muted-foreground md:text-sm";
