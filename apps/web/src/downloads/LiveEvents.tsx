import type { DownloadProgress } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

import { applyDownloadChange, downloadKeys } from "@/api/downloads";
import { exportsKey } from "@/api/exports";
import { itemKey, refreshLibraryLists } from "@/api/library";
import { followLiveEvents } from "@/api/liveEvents";
import { noticesKey } from "@/api/notices";
import { previewsKey } from "@/api/previews";
import { streamChannelsKey } from "@/api/streamChannels";
import { refreshActivityHolding } from "@/api/subscriptions";
import { notify } from "@/components/ui/sonner";

import { skipsOutcome } from "./skipsOutcome";

const Progress = createContext<ReadonlyMap<string, DownloadProgress> | null>(null);

const lists = { list: downloadKeys.list(false), active: downloadKeys.active };

/**
 * The shell's one live stream (shared by this browser's tabs, `followLiveEvents`): download changes
 * go into the person's cached lists (and fetch a subscription's activity holding the download
 * again), progress into a map by fetch key, and a notice or previews
 * nudge fetches the notifications or the hover previews being made again. A finished download, or
 * an upload filed (the library nudge), fetches the library's lists again, so a new video shows up
 * where the person is looking. A SponsorBlock refetch's outcome fetches its entry and the person's
 * copies to save again, and says how it went (a quiet refresh, as the page opened, says nothing).
 * After a gap all of them are fetched again.
 */
export function LiveEventsProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [progress, setProgress] = useState<ReadonlyMap<string, DownloadProgress>>(() => new Map());
  useEffect(
    () =>
      followLiveEvents((message) => {
        if (message.kind === "gap") {
          for (const queryKey of [
            lists.list,
            lists.active,
            noticesKey,
            previewsKey,
            streamChannelsKey,
            downloadKeys.batches,
            downloadKeys.broadcasts,
          ]) {
            void client.invalidateQueries({ queryKey });
          }
          void client.invalidateQueries({ queryKey: downloadKeys.ready, exact: true });
          void refreshLibraryLists(client);
          return;
        }
        const event = message.event;
        switch (event.type) {
          case "progress":
            setProgress((old) => new Map(old).set(event.fetchKey, event.progress));
            return;
          case "state":
            applyDownloadChange(client, lists, { download: event.download });
            // A playlist's counts moved, or its last video settled.
            void client.invalidateQueries({ queryKey: downloadKeys.batches });
            refreshActivityHolding(client, event.download.id);
            if (event.download.state === "done") void refreshLibraryLists(client);
            // A recording started or over: a live channel's Download VOD grays out or comes back.
            void client.invalidateQueries({ queryKey: streamChannelsKey });
            return;
          case "removed":
            applyDownloadChange(client, lists, { removed: event.id });
            return;
          case "notice":
            void client.invalidateQueries({ queryKey: noticesKey });
            return;
          case "previews":
            void client.invalidateQueries({ queryKey: previewsKey });
            return;
          case "library":
            void refreshLibraryLists(client);
            return;
          case "streamChannels":
            void client.invalidateQueries({ queryKey: streamChannelsKey });
            return;
          case "requests":
            // Only the list: an open preview's own request is the picker's to keep.
            void client.invalidateQueries({ queryKey: downloadKeys.ready, exact: true });
            // A live link that started or stopped waiting for its broadcast to end.
            void client.invalidateQueries({ queryKey: downloadKeys.broadcasts });
            void client.invalidateQueries({ queryKey: streamChannelsKey });
            // A playlist queued, or its rest cancelled together, which says so once for them all.
            for (const queryKey of [lists.list, lists.active, downloadKeys.batches]) {
              void client.invalidateQueries({ queryKey });
            }
            return;
          case "skips":
            void client.invalidateQueries({ queryKey: itemKey(event.entryId) });
            // A copy cut from the old segments may not be current now: Save asks for a new one.
            void client.invalidateQueries({ queryKey: exportsKey });
            // A refresh as the page opened changes what it shows, and says nothing.
            if (!event.quiet) notify(skipsOutcome(event));
            return;
        }
      }),
    [client],
  );
  return <Progress.Provider value={progress}>{children}</Progress.Provider>;
}

/** The live progress of the person's fetches, by fetch key (inside `LiveEventsProvider`). */
export function useMyDownloadProgress(): ReadonlyMap<string, DownloadProgress> {
  const progress = useContext(Progress);
  if (progress === null) throw new Error("useMyDownloadProgress needs a LiveEventsProvider");
  return progress;
}
