import type { StreamChannel } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { EyeOff, MoreVertical, Play } from "lucide-react";

import { errorText } from "@/api/client";
import { editChannel, streamChannelsKey } from "@/api/streamChannels";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/ui/button";
import { ResponsiveMenu } from "@/components/ui/responsive-menu";
import { notify } from "@/components/ui/sonner";
import { tileMeta, tileTitle } from "@/library/VideoTile";
import { cn } from "@/lib/utils";

import { liveLine } from "./format";
import { useDownloadVod, vodAction } from "./downloadVod";
import { ChannelThumbnail } from "./StreamChannelTile";

/**
 * A saved channel live now, first in the Library's grid (docs/streams.md#channels): a video tile
 * whose thumbnail is the broadcast's image (or the channel's initial) with LIVE in the corner, then
 * the channel's avatar, the broadcast's title, the channel, the site and since when, and ⋮ (Watch,
 * Download VOD, Hide from Library). The thumbnail and the title watch it.
 */
export function LiveTile({ channel: ch }: { channel: StreamChannel }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const downloadVod = useDownloadVod();
  const watch = { to: "/streams/$channelId/watch", params: { channelId: ch.id } } as const;
  const hide = () => {
    editChannel(ch.id, { showInLibrary: false })
      .then(() => client.invalidateQueries({ queryKey: streamChannelsKey }))
      .then(() => {
        notify.success("Hidden from the Library", { detail: ch.name });
      })
      .catch((err: unknown) => {
        notify.error(errorText(err));
      });
  };
  return (
    <li className="grid content-start gap-3 max-md:gap-2.5">
      {/* The thumbnail watches it too. The title is the link keyboards and screen readers use, so
          this one stays out of the tab order and the accessibility tree. */}
      <Link {...watch} tabIndex={-1} aria-hidden className="block max-md:-mx-4">
        <ChannelThumbnail channel={ch} className="md:rounded-[0.75rem]" />
      </Link>
      <div className="flex gap-3">
        <Avatar name={ch.name} />
        <div className="min-w-0 flex-1">
          <Link
            {...watch}
            className={cn(
              tileTitle,
              "wrap-anywhere hover:underline focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none",
            )}
          >
            {ch.live.title ?? ch.name}
          </Link>
          <p className={cn("wrap-anywhere", tileMeta)}>{ch.name}</p>
          <p className={tileMeta}>{liveLine(ch)}</p>
        </div>
        <ResponsiveMenu
          title={ch.name}
          actions={[
            {
              label: "Watch",
              icon: Play,
              onSelect: () => {
                void navigate(watch);
              },
            },
            ...vodAction(ch, downloadVod),
            { label: "Hide from Library", icon: EyeOff, onSelect: hide },
          ]}
          trigger={
            <Button
              variant="ghost"
              size="icon"
              className="-mr-2 shrink-0"
              aria-label={`Actions for ${ch.name}`}
            >
              <MoreVertical className="size-5" aria-hidden />
            </Button>
          }
        />
      </div>
    </li>
  );
}
