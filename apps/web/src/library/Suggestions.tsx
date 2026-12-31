import { Link } from "@tanstack/react-router";

import { useLibrary } from "@/api/library";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { EntryMenu } from "./EntryMenu";
import { useConfirmRemove } from "./useConfirmRemove";
import { useGridDialogs } from "./useGridDialogs";
import { addedAgo, VideoThumbnail } from "./VideoTile";

/**
 * The thumbnail's share of a row: 40% of it, never under 10.5rem (a phone's column). Stacked under
 * the details (the watch page's container under `@6xl`), it stops at 20rem, so a long list of wide
 * rows doesn't make the page endless; beside the player it fills its 40%.
 */
const thumb = "w-[40%] min-w-42 max-w-80 shrink-0 rounded-[0.5rem] @6xl:max-w-none";

/**
 * What to watch next, beside the player: for now the newest videos in the library, leaving out
 * those the person's playlists or channels hide and the one playing (`currentId`; none beside a
 * stream). One per row, each one link across the whole column: the thumbnail grows with it
 * (`thumb`, capped when stacked under the details) and plays the video's hover preview as a library
 * tile does, always starting muted beside the playing video, and the title, channel and when it was
 * added fill the rest beside it. Over its corner, beside the link rather than in it, the row has
 * the video's ⋮ (`EntryMenu`, a library tile's): at its top right from md up, its bottom right on a
 * phone, the title or the lines under it keeping clear of it.
 */
export function Suggestions({ currentId }: { currentId?: string }) {
  const library = useLibrary();
  const list = (library.data ?? []).filter((e) => e.id !== currentId);
  const dialogs = useGridDialogs(list);
  const remove = useConfirmRemove();
  if (library.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading suggestions" className="grid gap-2">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} aria-hidden className="flex gap-3">
            <Skeleton className={cn("aspect-video", thumb)} />
            <div className="grid flex-1 content-start gap-2 pt-1">
              <Skeleton className="h-3 w-[90%]" />
              <Skeleton className="h-3 w-[60%]" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (list.length === 0) return null;
  return (
    <section aria-labelledby="suggestions-heading" className="grid content-start gap-3">
      <h2 id="suggestions-heading" className="text-base font-bold">
        From your library
      </h2>
      <ul className="grid gap-2">
        {list.map((e) => (
          <li key={e.id} className="group relative">
            {/* The row stays lit while its ⋮ is pointed at. */}
            <Link
              to="/library/$entryId"
              params={{ entryId: e.id }}
              className="flex gap-3 rounded-[0.625rem] outline-none group-hover:bg-raised/60 focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45"
            >
              <VideoThumbnail entry={e} className={thumb} preview quiet />
              <span className="grid min-w-0 flex-1 content-start gap-1 py-0.5 pr-1">
                <span className="line-clamp-2 text-sm font-medium md:pr-9">{e.title}</span>
                {e.channel === null ? null : (
                  <span className="truncate text-xs text-muted-foreground max-md:pr-10">
                    {e.channel}
                  </span>
                )}
                <span className="text-xs text-muted-foreground max-md:pr-10">
                  {addedAgo(e.addedAt)}
                </span>
              </span>
            </Link>
            <EntryMenu
              entry={e}
              onRemove={() => {
                remove.ask(e);
              }}
              onEdit={() => {
                dialogs.edit(e.id);
              }}
              onSaveToPlaylist={() => {
                dialogs.save([e.id]);
              }}
              className="absolute right-0 max-md:bottom-0 max-md:size-11 md:top-0"
            />
          </li>
        ))}
      </ul>
      {remove.dialog}
      {dialogs.dialogs}
    </section>
  );
}
