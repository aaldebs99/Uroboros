import {
  CancelledBatch,
  Download,
  DownloadBatch,
  DownloadRequest,
  FormatProfile,
  QueueSelectionResult,
  ReadyPreview,
  type DownloadProgress,
  type NewDownloadBody,
} from "@uroboros/contract";
import { type QueryClient, skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { z } from "zod";

import { deleteJson, getJson, postJson, postNoContent, putNoContent } from "./client";
import { openStream } from "./liveEvents";

export const downloadKeys = {
  profiles: ["api", "format-profiles"] as const,
  list: (all: boolean) => ["api", "downloads", all ? "all" : "mine"] as const,
  /** The caller's queued and running downloads, for the bell. */
  active: ["api", "downloads", "active"] as const,
  /** Finished downloads the library's list doesn't have yet (`landDownload`); never fetched. */
  landing: ["api", "downloads", "landing"] as const,
  request: (id: string) => ["api", "downloads", "requests", id] as const,
  /** The caller's pasted playlists and channels waiting for a pick, for the bell. */
  ready: ["api", "downloads", "requests"] as const,
  /** The caller's queued playlists and channels with videos still waiting, to cancel together. */
  batches: ["api", "downloads", "batches"] as const,
  /** The caller's pasted links that are no download yet: failed, or waiting (docs/downloads.md "Flow"). */
  links: ["api", "downloads", "links"] as const,
  /** The caller's live links waiting for their broadcasts to end (docs/downloads.md "Live links"). */
  broadcasts: ["api", "downloads", "broadcasts"] as const,
};

/** The format profiles anyone signed in may pick from; the default is flagged. */
export function useProfiles() {
  return useQuery({
    queryKey: downloadKeys.profiles,
    queryFn: ({ signal }) => getJson("/api/format-profiles", z.array(FormatProfile), { signal }),
  });
}

/**
 * Starts a download: the server probes the link. A video moves on by itself; a playlist or channel
 * comes back `choosing` and is finished from its preview (`/downloads?request=<id>`).
 */
export function submitDownload(body: NewDownloadBody): Promise<DownloadRequest> {
  return postJson("/api/downloads", DownloadRequest, body);
}

/** A pasted link; polled every second while a worker probes it. */
export function useRequest(id: string | null) {
  return useQuery({
    queryKey: downloadKeys.request(id ?? ""),
    enabled: id !== null,
    queryFn: ({ signal }) =>
      getJson(`/api/downloads/requests/${encodeURIComponent(id ?? "")}`, DownloadRequest, {
        signal,
      }),
    refetchInterval: (query) => (query.state.data?.state === "probing" ? 1000 : false),
  });
}

/** Asks a worker to list YouTube's top videos for `query`: a request polled like a pasted link's. */
export function searchYouTube(query: string): Promise<DownloadRequest> {
  return postJson("/api/downloads/search", DownloadRequest, { query });
}

/**
 * The caller's pasted playlists and channels whose previews wait for a pick, for a day from when
 * each was ready (docs/downloads.md); the stream's `requests` nudge says when they change.
 */
export function useReadyPreviews() {
  return useQuery({
    queryKey: downloadKeys.ready,
    queryFn: ({ signal }) => getJson("/api/downloads/requests", z.array(ReadyPreview), { signal }),
  });
}

/**
 * The caller's live links that can't be fetched from their start, waiting for their broadcasts to
 * end; the stream's `requests` nudge says when they change.
 */
export function useWaitingBroadcasts() {
  return useQuery({
    queryKey: downloadKeys.broadcasts,
    queryFn: ({ signal }) =>
      getJson("/api/downloads/broadcasts", z.array(DownloadRequest), { signal }),
  });
}

/**
 * The caller's pasted links that failed as they were looked at, or wait to be, for the queue; the
 * stream's `requests` nudge says when they change.
 */
export function useStuckLinks() {
  return useQuery({
    queryKey: downloadKeys.links,
    queryFn: ({ signal }) => getJson("/api/downloads/links", z.array(DownloadRequest), { signal }),
  });
}

/**
 * Throws away a playlist or channel still waiting for its pick, or a live link waiting for its
 * broadcast to end, of which nothing is queued; or removes a link that failed.
 */
export const discardRequest = (id: string) =>
  deleteJson(`/api/downloads/requests/${encodeURIComponent(id)}`);

/**
 * The caller's queued playlists and channels with videos still queued or downloading; the stream's
 * `state` and `requests` events say when they change.
 */
export function useBatches() {
  return useQuery({
    queryKey: downloadKeys.batches,
    queryFn: ({ signal }) => getJson("/api/downloads/batches", z.array(DownloadBatch), { signal }),
  });
}

/** Cancels every video of a queued playlist or channel still waiting; answers how many. */
export const cancelBatch = (id: string) =>
  postJson(`/api/downloads/requests/${encodeURIComponent(id)}/cancel`, CancelledBatch);

/** Keeps the entries picked so far in a preview, so it opens with them again. */
export function saveSelection(id: string, entryIds: string[]): Promise<void> {
  return putNoContent(`/api/downloads/requests/${encodeURIComponent(id)}/selection`, {
    entryIds,
  });
}

/** Queues the entries picked in a preview, `useCookies` with the caller's cookies for their sites. */
export function queueSelection(id: string, entryIds: string[], useCookies = false) {
  return postJson(`/api/downloads/requests/${encodeURIComponent(id)}/queue`, QueueSelectionResult, {
    entryIds,
    ...(useCookies ? { useCookies } : {}),
  });
}

/** The caller's downloads (everyone's for an admin with `all`), active first. */
export function useDownloads(all: boolean) {
  return useQuery({
    queryKey: downloadKeys.list(all),
    queryFn: ({ signal }) =>
      getJson(`/api/downloads${all ? "?all=true" : ""}`, z.array(Download), { signal }),
  });
}

/** The caller's queued and running downloads, kept current by the live events. */
export function useActiveDownloads() {
  return useQuery({
    queryKey: downloadKeys.active,
    queryFn: ({ signal }) => getJson("/api/downloads?active=true", z.array(Download), { signal }),
  });
}

const isActive = (d: Download) => d.state === "queued" || d.state === "running";

/**
 * Puts a download's change into the cached lists: the newest first in the full list, and in or
 * out of the active one. A list not loaded yet stays unloaded.
 */
export function applyDownloadChange(
  client: QueryClient,
  lists: { list: readonly unknown[]; active?: readonly unknown[] },
  change: { download: Download } | { removed: string },
): void {
  const id = "download" in change ? change.download.id : change.removed;
  const put = (keep: boolean) => (old: Download[] | undefined) => {
    if (old === undefined) return undefined;
    const rest = old.filter((d) => d.id !== id);
    return "download" in change && keep ? [change.download, ...rest] : rest;
  };
  client.setQueryData<Download[]>(lists.list, put(true));
  if (lists.active !== undefined) {
    const keep = "download" in change && isActive(change.download);
    client.setQueryData<Download[]>(lists.active, put(keep));
  }
}

/**
 * Keeps a running download that finished on show in the Library until `listed` (its lists fetched
 * again) settles, so its tile gives way to the video's own with nothing in between.
 */
export function landDownload(client: QueryClient, done: Download, listed: Promise<unknown>): void {
  const ran = client
    .getQueryData<Download[]>(downloadKeys.active)
    ?.some((d) => d.id === done.id && d.state === "running");
  if (ran !== true) return;
  const put =
    (keep: boolean) =>
    (old: Download[] = []) => {
      const rest = old.filter((d) => d.id !== done.id);
      return keep ? [done, ...rest] : rest;
    };
  client.setQueryData<Download[]>(downloadKeys.landing, put(true));
  void listed.finally(() => {
    client.setQueryData<Download[]>(downloadKeys.landing, put(false));
  });
}

/** The person's downloads that finished a moment ago, until the library's list has them. */
export function useLandingDownloads(): readonly Download[] {
  return useQuery<Download[]>({ queryKey: downloadKeys.landing, queryFn: skipToken }).data ?? [];
}

export const cancelDownload = (id: string) =>
  postNoContent(`/api/downloads/${encodeURIComponent(id)}/cancel`);
export const retryDownload = (id: string) =>
  postNoContent(`/api/downloads/${encodeURIComponent(id)}/retry`);
/** Stops a live recording early, keeping what it has (docs/downloads.md "Live links"). */
export const stopDownload = (id: string) =>
  postNoContent(`/api/downloads/${encodeURIComponent(id)}/stop`);
/** Lets a download held for its size go ahead (docs/downloads.md "Large downloads"). */
export const confirmDownload = (id: string) =>
  postNoContent(`/api/downloads/${encodeURIComponent(id)}/confirm`);
/**
 * Dismisses the toasts asking about these held downloads: here at once, and on the person's other
 * devices as the server tells them.
 */
export async function dismissSizeToasts(client: QueryClient, ids: readonly string[]) {
  // A list asked for before this would bring them back.
  await client.cancelQueries({ queryKey: downloadKeys.active });
  client.setQueryData<Download[]>(downloadKeys.active, (old) =>
    old?.map((d) =>
      d.sizeHold !== null && ids.includes(d.id)
        ? { ...d, sizeHold: { ...d.sizeHold, toast: false } }
        : d,
    ),
  );
  try {
    await Promise.all(
      ids.map((id) => postNoContent(`/api/downloads/${encodeURIComponent(id)}/dismiss`)),
    );
  } finally {
    // What the server has now: those it couldn't dismiss, and whatever the list cancelled had.
    void client.invalidateQueries({ queryKey: downloadKeys.active });
  }
}

/**
 * Follows everyone's live download events, for an admin's everyone view: state changes go into
 * that list's cache, progress into the returned map (by fetch key). The caller's own view uses the
 * shell's shared stream instead (`useMyDownloadProgress`).
 */
export function useEveryoneDownloadEvents(enabled: boolean): Map<string, DownloadProgress> {
  const client = useQueryClient();
  const [progress, setProgress] = useState(() => new Map<string, DownloadProgress>());
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const list = downloadKeys.list(true);
    return openStream("/api/downloads/events?all=true", (message) => {
      if (message.kind === "gap") {
        void client.invalidateQueries({ queryKey: list });
        return;
      }
      const event = message.event;
      if (event.type === "progress") {
        setProgress((old) => new Map(old).set(event.fetchKey, event.progress));
      } else if (event.type === "state") {
        applyDownloadChange(client, { list }, { download: event.download });
      } else if (event.type === "removed") {
        applyDownloadChange(client, { list }, { removed: event.id });
      }
    });
  }, [enabled, client]);
  return progress;
}
