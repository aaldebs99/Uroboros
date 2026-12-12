import type { StreamChannel, VodUnderWay } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useEffect } from "react";

import { streamChannelsKey } from "@/api/streamChannels";
import type { MenuAction } from "@/components/ui/responsive-menu";
import { notify } from "@/components/ui/sonner";
import { useStartDownload } from "@/downloads/useStartDownload";

/** Why Download VOD is grayed out: the person's download of the broadcast is under way. */
export const VOD_UNDER_WAY = {
  downloading: "Already downloading this broadcast's VOD",
  waiting: "Waiting for the broadcast to end to download its VOD",
} as const satisfies Record<VodUnderWay, string>;

/**
 * Download VOD from a live channel's ⋮ (docs/streams.md#download-vod): pastes its live link, as
 * the stream's page does. Its outcome is a toast, a failure's too (a menu has no room to say it),
 * and the channels are asked again, so the row grays out while the download is under way.
 */
export function useDownloadVod(): (ch: StreamChannel) => void {
  const client = useQueryClient();
  const download = useStartDownload(() => {
    void client.invalidateQueries({ queryKey: streamChannelsKey });
  });
  const { error } = download;
  useEffect(() => {
    if (error !== null) notify.error(error);
  }, [error]);
  return (ch) => {
    download.start({ url: ch.liveUrl });
  };
}

/**
 * A channel's Download VOD row, while it is live (none otherwise): grayed out while its person's
 * download of the broadcast is under way, saying why.
 */
export function vodAction(ch: StreamChannel, download: (ch: StreamChannel) => void): MenuAction[] {
  if (ch.live.state !== "live") return [];
  return [
    {
      label: "Download VOD",
      icon: Download,
      disabled: ch.vod !== null,
      ...(ch.vod === null ? {} : { note: VOD_UNDER_WAY[ch.vod] }),
      onSelect: () => {
        download(ch);
      },
    },
  ];
}
