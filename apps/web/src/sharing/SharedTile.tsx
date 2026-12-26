import type { SharedWithMe } from "@uroboros/contract";
import { Link } from "@tanstack/react-router";
import { ListVideo } from "lucide-react";

import { cn } from "@/lib/utils";

import { SponsorLabel } from "../library/SponsorLabel";
import { PreviewSurface } from "../library/ThumbnailPreview";
import { tileMeta, tileTitle } from "../library/VideoTile";

/** Where a shared thing opens: the caller's own in their library, someone else's playlist on its share page. */
function linkFor(share: SharedWithMe & { mine?: boolean }) {
  if (share.kind === "clip") {
    return { to: "/shared/clips/$exportId", params: { exportId: share.id } } as const;
  }
  if (share.kind === "entry") {
    return { to: "/library/$entryId", params: { entryId: share.id } } as const;
  }
  if (share.mine === true) {
    return { to: "/library/playlists/$playlistId", params: { playlistId: share.id } } as const;
  }
  return { to: "/shared/$shareId", params: { shareId: share.shareId } } as const;
}

/**
 * A shared video or playlist as a tile: its thumbnail (a video's SponsorBlock whole-video label in
 * its top-left corner), title, and who shared it.
 */
export function SharedTile({ share }: { share: SharedWithMe & { mine?: boolean } }) {
  const meta = [
    share.mine === true ? "yours" : `from ${share.owner}`,
    share.count === null ? null : `${String(share.count)} videos`,
  ].filter(Boolean);
  return (
    <li className="grid gap-3">
      <Link
        {...linkFor(share)}
        className="grid gap-3 rounded-[0.75rem] focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none"
      >
        <PreviewSurface
          entryId={share.kind === "entry" && share.hasVideo ? share.id : null}
          className="relative @container/thumb aspect-video overflow-hidden rounded-[0.75rem] bg-raised"
        >
          {share.thumbnailUrl === null ? (
            <ListVideo
              className="absolute inset-0 m-auto size-8 text-muted-foreground"
              aria-hidden
            />
          ) : (
            <img
              src={share.thumbnailUrl}
              alt=""
              loading="lazy"
              className="size-full object-cover"
            />
          )}
          {share.sponsorLabel === null ? null : (
            <SponsorLabel label={share.sponsorLabel} className="absolute top-1.5 left-1.5" />
          )}
        </PreviewSurface>
        <span className={tileTitle}>{share.title}</span>
      </Link>
      <span className={cn("-mt-2", tileMeta)}>{meta.join(" · ")}</span>
    </li>
  );
}
