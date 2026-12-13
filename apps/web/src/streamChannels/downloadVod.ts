import type { StreamChannel, VodUnderWay } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useEffect, useState } from "react";

import { streamChannelsKey } from "@/api/streamChannels";
import type { MenuAction } from "@/components/ui/responsive-menu";
import { notify } from "@/components/ui/sonner";
import { useStartDownload } from "@/downloads/useStartDownload";

/** Why Download VOD is grayed out: the person's download of the broadcast is under way. */
export const VOD_UNDER_WAY = {
  downloading: "Already downloading this broadcast's VOD",
  waiting: "Waiting for the broadcast to end to download its VOD",
} as const satisfies Record<VodUnderWay, string>;

/** One channel tile's Download VOD: asks for it, and says whether that is still on its way. */
export interface DownloadVod {
  start: (ch: StreamChannel) => void;
  /** Asked, and the channels not yet asked again (whose `vod` grays the row out from then on). */
  busy: boolean;
}

/**
 * Download VOD from a live channel's ⋮ (docs/streams.md#download-vod): pastes its live link, as
 * the stream's page does. Its outcome is a toast, a failure's too (a menu has no room to say it),
 * and the channels are asked again, so the row grays out while the download is under way. Each
 * tile has its own, so one channel's request grays out its row alone.
 */
export function useDownloadVod(): DownloadVod {
  const client = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const download = useStartDownload(() => {
    // Called as the request comes back: busy until the channels say where it got to.
    setRefreshing(true);
    void client.invalidateQueries({ queryKey: streamChannelsKey }).finally(() => {
      setRefreshing(false);
    });
  });
  const { error } = download;
  useEffect(() => {
    if (error !== null) notify.error(error);
  }, [error]);
  return {
    start: (ch) => {
      download.start({ url: ch.liveUrl });
    },
    busy: download.pending || refreshing,
  };
}

/**
 * A channel's Download VOD row, while it is live (none otherwise): grayed out while it is being
 * asked for, and while its person's download of the broadcast is under way, saying why.
 */
export function vodAction(ch: StreamChannel, download: DownloadVod): MenuAction[] {
  if (ch.live.state !== "live") return [];
  return [
    {
      label: "Download VOD",
      icon: Download,
      disabled: download.busy || ch.vod !== null,
      ...(ch.vod === null ? {} : { note: VOD_UNDER_WAY[ch.vod] }),
      onSelect: () => {
        download.start(ch);
      },
    },
  ];
}
