import type { Download, DownloadProgress } from "@uroboros/contract";
import { Link } from "@tanstack/react-router";
import { LoaderCircle } from "lucide-react";

import { Avatar } from "@/components/Avatar";
import { phaseLabel } from "@/components/StatusBadge";
import { tileMeta, tileTitle } from "@/library/VideoTile";
import { cn } from "@/lib/utils";

import { formatDuration, progressDetail } from "./format";
import { useMyDownloadProgress } from "./LiveEvents";

/** "Downloading 42% · 12.4 MB/s · 0:38 left", as far as it is known; "Starting" before that. */
function progressLine(progress: DownloadProgress | null): string {
  if (progress === null) return "Starting";
  const label = phaseLabel(progress);
  const { percent } = progress;
  const how = percent === null ? label : `${label} ${String(Math.round(percent))}%`;
  return [how, progressDetail(progress)].filter((part) => part !== "").join(" · ");
}

/**
 * A video still downloading, in the Library's grid (docs/library.md#videos-and-audio): a video tile
 * whose thumbnail is dimmed under a spinner (none until yt-dlp has written it), then the channel's
 * avatar, the title, the channel and how far it is. It opens Downloads: there is no video yet.
 */
export function DownloadingTile({ download: d }: { download: Download }) {
  const progress = useMyDownloadProgress().get(d.fetchKey) ?? d.progress;
  const title = d.title ?? d.url;
  const video = d.video;
  return (
    <li aria-label={`Downloading: ${title}`} className="grid content-start gap-3 max-md:gap-2.5">
      {/* The title is the link keyboards and screen readers use, so this one stays out of the tab
          order and the accessibility tree. */}
      <Link to="/downloads" tabIndex={-1} aria-hidden className="block max-md:-mx-4">
        <span className="relative block aspect-video overflow-hidden bg-raised md:rounded-[0.75rem]">
          {video?.thumbnailUrl == null ? null : (
            <img src={video.thumbnailUrl} alt="" className="size-full object-cover opacity-50" />
          )}
          <span className="absolute inset-0 m-auto grid size-14 place-items-center rounded-full bg-overlay text-overlay-foreground">
            <LoaderCircle className="size-7 animate-spin" />
          </span>
          {video?.duration == null ? null : (
            <span className="absolute right-1.5 bottom-1.5 rounded-[0.25rem] bg-overlay px-1 py-0.5 text-xs font-medium text-overlay-foreground tabular-nums">
              {formatDuration(video.duration)}
            </span>
          )}
        </span>
      </Link>
      <div className="flex gap-3">
        <Avatar name={video?.channel ?? null} />
        <div className="min-w-0 flex-1">
          <Link
            to="/downloads"
            className={cn(
              tileTitle,
              "wrap-anywhere hover:underline focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none",
            )}
          >
            {title}
          </Link>
          {video?.channel == null ? null : <p className={tileMeta}>{video.channel}</p>}
          <p className={cn("tabular-nums", tileMeta)}>{progressLine(progress)}</p>
        </div>
      </div>
    </li>
  );
}
