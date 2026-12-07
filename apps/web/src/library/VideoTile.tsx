import type { LibraryEntry, LibraryPageEntry } from "@uroboros/contract";
import { Link } from "@tanstack/react-router";
import { Download, Film, ListPlus, MoreVertical } from "lucide-react";

import { entrySaveLink } from "@/api/library";
import { Avatar } from "@/components/Avatar";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { type MenuAction, ResponsiveMenu } from "@/components/ui/responsive-menu";
import { SelectableRow } from "@/components/ui/selectable-row";
import { formatBytes, formatDuration } from "@/downloads/format";

import { useEntryActions } from "./entryMenu";
import { MatchLine } from "./MatchLine";
import { saveAction } from "./saveInWindow";
import { PreviewSurface } from "./ThumbnailPreview";

const added = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

/** "added today", "added 3 days ago": days are close enough for a library. */
export function addedAgo(iso: string): string {
  const days = Math.round((new Date(iso).getTime() - Date.now()) / 86_400_000);
  return `added ${added.format(days, "day")}`;
}

/**
 * A video's 16:9 thumbnail with its duration badge and, once started, the watched bar. With
 * `preview`, it plays the video's hover preview while a mouse rests on it or after a press and hold
 * (`ThumbnailPreview.tsx`); the small rows leave it off, where a hover means picking.
 */
export function VideoThumbnail({
  entry,
  className,
  preview = false,
}: {
  entry: LibraryEntry;
  className?: string;
  preview?: boolean;
}) {
  const watched = entry.progress;
  // No bar until started: a video started over (Mark as unwatched) has none either.
  const fraction =
    watched === null || watched.duration <= 0
      ? null
      : watched.watched
        ? 1
        : watched.position <= 0
          ? null
          : Math.min(1, watched.position / watched.duration);
  return (
    <PreviewSurface
      entryId={preview && entry.hasVideo ? entry.id : null}
      className={cn("relative aspect-video overflow-hidden bg-raised", className)}
    >
      {entry.thumbnailUrl === null ? (
        <Film className="absolute inset-0 m-auto size-8 text-muted-foreground" aria-hidden />
      ) : (
        <img src={entry.thumbnailUrl} alt="" loading="lazy" className="size-full object-cover" />
      )}
      {entry.duration === null ? null : (
        <span className="absolute right-1.5 bottom-1.5 rounded-[0.25rem] bg-overlay px-1 py-0.5 text-xs font-medium text-overlay-foreground tabular-nums">
          {formatDuration(entry.duration)}
        </span>
      )}
      {fraction === null ? null : (
        <span
          aria-hidden
          data-watched-bar
          className="absolute inset-x-0 bottom-0 h-1 bg-white/35 [[data-previewing]_&]:hidden"
        >
          <span
            className="block h-full bg-primary"
            style={{ width: `${String(fraction * 100)}%` }}
          />
        </span>
      )}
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
      <VideoThumbnail entry={entry} className="rounded-[0.75rem]" />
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
 * A bare tile: the thumbnail, then the avatar, a two-line title, the meta line (and, with a search,
 * where it matched) and ⋮. Its ⋮ has Save and Save to playlist, then every row the watch page's ⋮
 * has (`useEntryActions`): it is the person's own entry, so Edit details and Remove too. In select
 * mode (`select`) it is a checkbox instead (`SelectableTile`).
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
  const [first, ...rest] = useEntryActions({ ...entry, sharedBy: null }, { onEdit, onRemove });
  if (select !== undefined) return <SelectableTile entry={entry} select={select} />;
  const actions: MenuAction[] = [
    saveAction("Save", Download, `/api/library/${entry.id}/file`, (token) =>
      entrySaveLink(entry.id, token),
    ),
    { label: "Save to playlist", icon: ListPlus, onSelect: onSaveToPlaylist },
    ...(first === undefined ? [] : [{ ...first, separated: true }]),
    ...rest,
  ];
  return (
    <li className="grid gap-3 max-md:gap-2.5">
      {/* The thumbnail opens the video too. The title is the link keyboards and screen readers
          use, so this one stays out of the tab order and the accessibility tree. */}
      <Link
        to="/library/$entryId"
        params={{ entryId: entry.id }}
        tabIndex={-1}
        aria-hidden
        className="block max-md:-mx-4"
      >
        <VideoThumbnail entry={entry} className="md:rounded-[0.75rem]" preview />
      </Link>
      <div className="flex gap-3">
        <Avatar name={entry.channel} />
        <div className="min-w-0 flex-1">
          <Link
            to="/library/$entryId"
            params={{ entryId: entry.id }}
            className={cn(
              tileTitle,
              "hover:underline focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none",
            )}
          >
            {entry.title}
          </Link>
          {entry.channel === null ? null : entry.channelKey === null ? (
            <p className={tileMeta}>{entry.channel}</p>
          ) : (
            <Link
              to="/library/channels/$channelKey"
              params={{ channelKey: entry.channelKey }}
              className={cn("block hover:text-foreground hover:underline", tileMeta)}
            >
              {entry.channel}
            </Link>
          )}
          <p className={tileMeta}>{metaLine(entry)}</p>
          {/* With a search, where it matched (none when its title or channel did). */}
          {entry.match == null ? null : (
            <MatchLine entryId={entry.id} match={entry.match} className={cn("mt-1", tileMeta)} />
          )}
        </div>
        <ResponsiveMenu
          title={`Actions for ${entry.title}`}
          actions={actions}
          trigger={
            <Button
              variant="ghost"
              size="icon"
              className="-mr-2 shrink-0"
              aria-label={`Actions for ${entry.title}`}
            >
              <MoreVertical className="size-5" />
            </Button>
          }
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
