import type { LibraryKind } from "@uroboros/contract";
import type { ReactNode } from "react";

import { useActiveDownloads, useLandingDownloads } from "@/api/downloads";
import { useChannels } from "@/api/library";
import { DownloadingTile } from "@/downloads/DownloadingTile";

/**
 * The person's videos downloading now, as tiles for the front of Library › Videos, or the sound
 * alone for Audio (docs/library.md#videos-and-audio); what only waits in the queue is left out. One
 * that finished stays until the library's list has it. A channel hidden from the library keeps its
 * downloads out too, unless `showHidden`. None unless `shown` (nothing narrows the view).
 */
export function useDownloadingTiles(
  kind: LibraryKind,
  { shown, showHidden }: { shown: boolean; showHidden: boolean },
): ReactNode[] {
  const active = useActiveDownloads().data ?? [];
  const landing = useLandingDownloads();
  const channels = useChannels();
  // Until it is known which channels are hidden, none of theirs may flash by.
  if (!shown || (channels.isPending && !showHidden)) return [];
  const hidden = new Set(
    showHidden ? [] : channels.data?.filter((c) => c.hideFromLibrary).map((c) => c.key),
  );
  return [...active.filter((d) => d.state === "running"), ...landing]
    .filter((d) => d.audioOnly === (kind === "audio"))
    .filter((d) => d.video?.channelKey == null || !hidden.has(d.video.channelKey))
    .map((d) => <DownloadingTile key={d.id} download={d} />);
}
