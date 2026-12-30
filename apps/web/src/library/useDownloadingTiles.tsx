import type { LibraryKind } from "@uroboros/contract";
import type { ReactNode } from "react";

import { useActiveDownloads, useLandingDownloads } from "@/api/downloads";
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
  if (!shown) return [];
  return (
    [...active.filter((d) => d.state === "running"), ...landing]
      // A refetch's video is in the library already (docs/library.md "Versions").
      .filter((d) => d.versionOf === null)
      .filter((d) => d.audioOnly === (kind === "audio"))
      .filter((d) => showHidden || !d.hidden)
      .map((d) => <DownloadingTile key={d.id} download={d} />)
  );
}
