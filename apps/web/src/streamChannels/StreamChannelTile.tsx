import type { StreamChannel } from "@uroboros/contract";
import { Link } from "@tanstack/react-router";
import { EllipsisVertical, Pencil, Play, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";

import { Avatar } from "@/components/Avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ResponsiveMenu, type MenuAction } from "@/components/ui/responsive-menu";
import { tileMeta, tileTitle } from "@/library/VideoTile";
import { cn } from "@/lib/utils";

import { type DownloadVod, useDownloadVod, vodAction } from "./downloadVod";
import { checksLine, liveBadge } from "./format";

/**
 * What a tile's menu does; the page owns the requests, the edit dialog and the confirmation. Download
 * VOD is the tile's own (`downloadVod.ts`), so asking for one channel's grays out its row alone.
 */
export interface ChannelActions {
  watch: (ch: StreamChannel) => void;
  check: (ch: StreamChannel) => void;
  edit: (ch: StreamChannel) => void;
  remove: (ch: StreamChannel) => void;
}

/** Watching a channel: its watch route starts the stream and opens its page. */
const watchLink = (ch: StreamChannel) =>
  ({ to: "/streams/$channelId/watch", params: { channelId: ch.id } }) as const;

function menuFor(ch: StreamChannel, actions: ChannelActions, vod: DownloadVod): MenuAction[] {
  return [
    {
      label: "Watch",
      icon: Play,
      onSelect: () => {
        actions.watch(ch);
      },
    },
    ...vodAction(ch, vod),
    {
      label: "Check now",
      icon: RefreshCw,
      onSelect: () => {
        actions.check(ch);
      },
    },
    {
      label: "Edit",
      icon: Pencil,
      onSelect: () => {
        actions.edit(ch);
      },
    },
    {
      label: "Remove",
      icon: Trash2,
      destructive: true,
      separated: true,
      onSelect: () => {
        actions.remove(ch);
      },
    },
  ];
}

/**
 * A channel's 16:9 thumbnail: the image its site shows of what it is live with (docs/streams.md
 * "Thumbnails"), or else its initial in a circle (an image that won't load falls back to it); and
 * in the corner, where a video shows its duration, whether it is live and whether its checks keep
 * failing, on the overlay color over an image.
 */
export function ChannelThumbnail({
  channel: ch,
  className,
}: {
  channel: StreamChannel;
  className?: string;
}) {
  const badge = liveBadge(ch.live);
  const [broken, setBroken] = useState<string | null>(null);
  const image =
    ch.live.thumbnailUrl !== null && ch.live.thumbnailUrl !== broken ? ch.live.thumbnailUrl : null;
  const onImage = image === null ? undefined : "bg-overlay";
  return (
    <div
      className={cn(
        "relative grid aspect-video place-items-center overflow-hidden bg-raised",
        className,
      )}
    >
      {image === null ? (
        <Avatar name={ch.name} className="size-24 bg-background text-4xl" />
      ) : (
        <img
          src={image}
          alt=""
          loading="lazy"
          className="absolute inset-0 size-full object-cover"
          onError={() => {
            setBroken(image);
          }}
        />
      )}
      {badge === null && ch.failures === 0 ? null : (
        <span className="absolute right-1.5 bottom-1.5 flex flex-wrap justify-end gap-1.5">
          {ch.failures > 0 ? (
            <Badge tone="destructive" className={onImage}>
              Checks failing
            </Badge>
          ) : null}
          {badge === null ? null : (
            <Badge tone={badge.tone} className={onImage}>
              {badge.label}
            </Badge>
          )}
        </span>
      )}
    </div>
  );
}

/**
 * One saved channel as a Library-style tile: the thumbnail, then its name (which watches it, as the
 * thumbnail does), what it is live with, how often it is checked and when it last was, a failing
 * check's error, and ⋮.
 */
export function StreamChannelTile({
  channel: ch,
  actions,
}: {
  channel: StreamChannel;
  actions: ChannelActions;
}) {
  const title = ch.live.state === "offline" ? null : ch.live.title;
  const vod = useDownloadVod();
  return (
    <li className="grid content-start gap-3 max-md:gap-2.5">
      {/* The thumbnail watches it too. The name is the link keyboards and screen readers use, so
          this one stays out of the tab order and the accessibility tree. */}
      <Link {...watchLink(ch)} tabIndex={-1} aria-hidden className="block max-md:-mx-4">
        <ChannelThumbnail channel={ch} className="md:rounded-[0.75rem]" />
      </Link>
      <div className="flex gap-3">
        <div className="min-w-0 flex-1">
          <Link
            {...watchLink(ch)}
            className={cn(
              tileTitle,
              "wrap-anywhere hover:underline focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none",
            )}
          >
            {ch.name}
          </Link>
          {title === null ? null : (
            <p className={cn("line-clamp-1 wrap-anywhere", tileMeta)}>{title}</p>
          )}
          <p className={tileMeta}>{checksLine(ch)}</p>
          {ch.failures > 0 && ch.error !== null ? (
            <p className="line-clamp-2 text-xs wrap-anywhere text-destructive md:text-sm">
              {ch.error}
            </p>
          ) : null}
        </div>
        <ResponsiveMenu
          title={ch.name}
          actions={menuFor(ch, actions, vod)}
          trigger={
            <Button
              variant="ghost"
              size="icon"
              className="-mr-2 shrink-0"
              aria-label={`Actions for ${ch.name}`}
            >
              <EllipsisVertical className="size-5" aria-hidden />
            </Button>
          }
        />
      </div>
    </li>
  );
}
