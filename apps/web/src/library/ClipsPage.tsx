import type { SavedClip } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Film, MoreVertical, Pencil, Scissors, Trash2 } from "lucide-react";
import { useState } from "react";

import { errorText } from "@/api/client";
import { removeClip, savedClipsKey, useSavedClips } from "@/api/savedClips";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { ResponsiveMenu } from "@/components/ui/responsive-menu";
import { notify } from "@/components/ui/sonner";
import { formatDuration } from "@/downloads/format";
import { cn } from "@/lib/utils";

import { clipLabel } from "./clipRange";
import { RenameClipDialog } from "./RenameClipDialog";
import { tileGrid, tileMeta, tileTitle } from "./VideoTile";
import { ViewTabs } from "./ViewTabs";

/** Where a clip opens: its video, at the clip, which the player marks and pauses at the end of. */
const linkTo = (clip: SavedClip) =>
  ({
    to: "/library/$entryId",
    params: { entryId: clip.entry.id },
    search: { t: clip.start, end: clip.end },
  }) as const;

/** The video's thumbnail with the clip's length, not the video's, on its badge. */
function ClipThumbnail({ clip }: { clip: SavedClip }) {
  return (
    <div className="relative aspect-video overflow-hidden bg-raised md:rounded-[0.75rem]">
      {clip.entry.thumbnailUrl === null ? (
        <Film className="absolute inset-0 m-auto size-8 text-muted-foreground" aria-hidden />
      ) : (
        <img
          src={clip.entry.thumbnailUrl}
          alt=""
          loading="lazy"
          className="size-full object-cover"
        />
      )}
      <span className="absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded-[0.25rem] bg-overlay px-1 py-0.5 text-xs font-medium text-overlay-foreground tabular-nums">
        <Scissors className="size-3.5" aria-hidden />
        {formatDuration(clip.end - clip.start)}
      </span>
    </div>
  );
}

/**
 * A clip's tile, as a video's: the thumbnail, then the avatar, the clip's name (else its video's
 * title), the video's title under a named one, the range and channel, and ⋮ with Rename and Remove.
 */
function ClipTile({
  clip,
  onRename,
  onRemove,
}: {
  clip: SavedClip;
  onRename: () => void;
  onRemove: () => void;
}) {
  const title = clip.name ?? clip.entry.title;
  return (
    <li className="grid gap-3 max-md:gap-2.5">
      {/* The title is the link keyboards and screen readers use; this one stays out of their way. */}
      <Link {...linkTo(clip)} tabIndex={-1} aria-hidden className="block max-md:-mx-4">
        <ClipThumbnail clip={clip} />
      </Link>
      <div className="flex gap-3">
        <Avatar name={clip.entry.channel} />
        <div className="min-w-0 flex-1">
          <Link
            {...linkTo(clip)}
            className={cn(
              tileTitle,
              "hover:underline focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none",
            )}
          >
            {title}
          </Link>
          {clip.name === null ? null : (
            <p className={cn(tileMeta, "truncate")}>{clip.entry.title}</p>
          )}
          <p className={cn(tileMeta, "tabular-nums")}>
            {[clipLabel(clip), clip.entry.channel].filter((part) => part !== null).join(" · ")}
          </p>
        </div>
        <ResponsiveMenu
          title={`Actions for ${title}`}
          actions={[
            { label: "Rename", icon: Pencil, onSelect: onRename },
            { label: "Remove", icon: Trash2, destructive: true, onSelect: onRemove },
          ]}
          trigger={
            <Button
              variant="ghost"
              size="icon"
              className="-mr-2 shrink-0"
              aria-label={`Actions for ${title}`}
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
 * Library › Clips (docs/sharing.md#clips): the person's saved clips, newest first, each opening its
 * video at the clip. A clip is saved by Save clip under a video, or by sharing it.
 */
export function ClipsPage() {
  const clips = useSavedClips();
  const client = useQueryClient();
  const confirm = useConfirm();
  const [renaming, setRenaming] = useState<SavedClip | null>(null);
  const list = clips.data ?? [];
  const remove = (clip: SavedClip) => {
    const title = clip.name ?? clip.entry.title;
    confirm.ask({
      title: `Remove "${title}" from Clips?`,
      description: `${clip.entry.title} stays in your library.`,
      confirmLabel: "Remove",
      destructive: true,
      onConfirm: () => {
        removeClip(clip.id)
          .then(() => {
            notify.success("Removed the clip.");
          })
          .catch((err: unknown) => {
            notify.error(`Could not remove the clip: ${errorText(err)}`);
          })
          .finally(() => void client.invalidateQueries({ queryKey: savedClipsKey }));
      },
    });
  };
  return (
    <section className="grid w-full grid-cols-1 gap-6">
      <ViewTabs />
      <PageHeader title="Clips" />
      {clips.isError ? <p className="text-destructive">{errorText(clips.error)}</p> : null}
      {clips.isSuccess && list.length === 0 ? (
        <EmptyState icon={Scissors} title="No clips yet.">
          Pick a clip in a video&apos;s player, then save or share it.
        </EmptyState>
      ) : (
        <ul className={tileGrid}>
          {list.map((c) => (
            <ClipTile
              key={c.id}
              clip={c}
              onRename={() => {
                setRenaming(c);
              }}
              onRemove={() => {
                remove(c);
              }}
            />
          ))}
        </ul>
      )}
      {renaming === null ? null : (
        <RenameClipDialog
          key={renaming.id}
          clip={renaming}
          open
          onOpenChange={(open) => {
            if (!open) setRenaming(null);
          }}
        />
      )}
      {confirm.dialog}
    </section>
  );
}
