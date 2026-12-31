import type {
  Download,
  DownloadEvent,
  DownloadProgress,
  DownloadRequest,
} from "@uroboros/contract";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

import { applyDownloadChange, downloadKeys, landDownload } from "@/api/downloads";
import { exportsKey } from "@/api/exports";
import { itemKey, refreshLibraryLists } from "@/api/library";
import { followLiveEvents } from "@/api/liveEvents";
import { noticesKey } from "@/api/notices";
import { playingKey } from "@/api/nowPlaying";
import { previewsKey } from "@/api/previews";
import { refreshOffersHolding, siteCookiesKey } from "@/api/siteCookies";
import { refreshLiveChannels, streamChannelsKey } from "@/api/streamChannels";
import { refreshActivityHolding } from "@/api/subscriptions";
import { notify } from "@/components/ui/sonner";

import { refetchOutcome } from "./refetchOutcome";
import { skipsOutcome } from "./skipsOutcome";

const Progress = createContext<ReadonlyMap<string, DownloadProgress> | null>(null);

const lists = { list: downloadKeys.list(false), active: downloadKeys.active };

/**
 * The links open in their panels that failed: a yes to cookies on another device has one looked at
 * again. Never a preview, whose ticks are its picker's to keep.
 */
function refetchFailedLinks(client: QueryClient): void {
  void client.invalidateQueries({
    queryKey: downloadKeys.ready,
    predicate: ({ state }) =>
      (state.data as Partial<DownloadRequest> | undefined)?.state === "failed",
  });
}

/** After a gap in the events: whatever they would have said. */
function refetchAll(client: QueryClient): void {
  for (const queryKey of [
    lists.list,
    lists.active,
    noticesKey,
    previewsKey,
    streamChannelsKey,
    playingKey,
    siteCookiesKey,
    downloadKeys.batches,
    downloadKeys.links,
    downloadKeys.broadcasts,
  ]) {
    void client.invalidateQueries({ queryKey });
  }
  void client.invalidateQueries({ queryKey: downloadKeys.ready, exact: true });
  refetchFailedLinks(client);
  void refreshLibraryLists(client);
}

/**
 * A download that finished: the library's lists are fetched again, its tile staying until they have
 * it, and a refetch's entry, whose new version it is (docs/library.md "Versions").
 */
function landed(client: QueryClient, download: Download): void {
  landDownload(client, download, refreshLibraryLists(client));
  if (download.versionOf !== null) {
    void client.invalidateQueries({ queryKey: itemKey(download.versionOf) });
    // A copy cut from the version before isn't current now: Save asks for a new one.
    void client.invalidateQueries({ queryKey: exportsKey });
  }
}

/**
 * A SponsorBlock refetch's outcome: its entry and the person's copies are fetched again (one cut
 * from the old segments may not be current now: Save asks for a new one), and it says how it went,
 * unless it was a refresh as the page opened.
 */
function skipsRefetched(
  client: QueryClient,
  event: Extract<DownloadEvent, { type: "skips" }>,
): void {
  void client.invalidateQueries({ queryKey: itemKey(event.entryId) });
  void client.invalidateQueries({ queryKey: exportsKey });
  if (!event.quiet) notify(skipsOutcome(event));
}

/**
 * The shell's one live stream (shared by this browser's tabs, `followLiveEvents`): download changes
 * go into the person's cached lists (and fetch a subscription's activity holding the download
 * again), progress into a map by fetch key, and a notice, previews or nowPlaying nudge fetches the
 * notifications, the hover previews being made or what the person plays again. A finished download, or
 * an upload filed (the library nudge), fetches the library's lists again, so a new video shows up
 * where the person is looking, and its placeholder stays until then (`landDownload`). A SponsorBlock refetch's outcome fetches its entry and the person's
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
          refetchAll(client);
          return;
        }
        const event = message.event;
        switch (event.type) {
          case "progress":
            setProgress((old) => new Map(old).set(event.fetchKey, event.progress));
            return;
          case "state":
            // Before it leaves the active list, which says whether it ran.
            if (event.download.state === "done") landed(client, event.download);
            applyDownloadChange(client, lists, { download: event.download });
            // A playlist's counts moved, or its last video settled.
            void client.invalidateQueries({ queryKey: downloadKeys.batches });
            refreshActivityHolding(client, event.download.id);
            refreshOffersHolding(client, event.download.id);
            refreshLiveChannels(client);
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
          case "nowPlaying":
            void client.invalidateQueries({ queryKey: playingKey });
            return;
          case "streamChannels":
            void client.invalidateQueries({ queryKey: streamChannelsKey });
            return;
          case "requests":
            void client.invalidateQueries({ queryKey: downloadKeys.ready, exact: true });
            refetchFailedLinks(client);
            // A live link that started or stopped waiting for its broadcast to end.
            void client.invalidateQueries({ queryKey: downloadKeys.broadcasts });
            refreshLiveChannels(client);
            // A playlist queued, or its rest cancelled together, which says so once for them all.
            for (const queryKey of [
              lists.list,
              lists.active,
              downloadKeys.batches,
              // A pasted link failed, waits, or is looked at again.
              downloadKeys.links,
              // Their saved cookies changed, or what a toast offers them for (under the same key).
              siteCookiesKey,
            ]) {
              void client.invalidateQueries({ queryKey });
            }
            return;
          case "skips":
            skipsRefetched(client, event);
            return;
          case "refetch":
            refetchOutcome(event);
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
