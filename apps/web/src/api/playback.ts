import { PlaybackSession, type PlaybackRequest } from "@uroboros/contract";
import { useQuery } from "@tanstack/react-query";

import { ApiError, deleteJson, getJson, postJson } from "./client";

/** A session's state, by its URL. */
export const sessionKey = (url: string) => ["api", "playback", url] as const;

/** How often to look while a session waits or starts, and to keep a running one alive. */
const STARTING_POLL_MS = 1000;
const ALIVE_PING_MS = 20_000;

/** Starts a playback session at an item's `playbackUrl` (docs/transcoding.md). */
export const startSession = (playbackUrl: string, request: PlaybackRequest) =>
  postJson(playbackUrl, PlaybackSession, request);

/**
 * A session's state: polled until it runs, then pinged so the server keeps it, in the background
 * too (a paused video in another tab still holds its place). `onGone` hears when it is gone or
 * was stopped (it idled out while the tab slept, say), or failed.
 */
export function useSession(url: string | null, onGone?: (why: "ended" | "failed") => void) {
  return useQuery({
    queryKey: sessionKey(url ?? ""),
    enabled: url !== null,
    queryFn: async ({ signal }) => {
      try {
        const s = await getJson(url ?? "", PlaybackSession, { signal });
        if (s.state === "stopped") onGone?.("ended");
        if (s.state === "failed") onGone?.("failed");
        return s;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) onGone?.("ended");
        throw err;
      }
    },
    retry: false,
    refetchIntervalInBackground: true,
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      if (state === "queued" || state === "starting") return STARTING_POLL_MS;
      return state === "running" ? ALIVE_PING_MS : false;
    },
  });
}

/**
 * Stops a session; `keepalive` lets it out as the page goes away (a beacon can't carry the CSRF
 * header). Failures don't matter: an abandoned session stops itself two minutes after its last
 * ping, or once its viewer's next session waits on it (docs/transcoding.md).
 */
export function stopSession(url: string): void {
  void deleteJson(url, { keepalive: true }).catch(() => undefined);
}

/** Where a tab keeps the URL of its watch page's live session (sessionStorage, the tab's own). */
export const TAB_SESSION_KEY = "uroboros.playbackSession";

/** The tab's watch page has this session live. */
export function rememberSession(url: string): void {
  try {
    sessionStorage.setItem(TAB_SESSION_KEY, url);
  } catch {
    // Storage off (a private window): a session left behind waits out its alive window instead.
  }
}

/** The page stopped `url` itself: nothing left behind (unless it already started another). */
export function forgetSession(url: string): void {
  try {
    if (sessionStorage.getItem(TAB_SESSION_KEY) === url) sessionStorage.removeItem(TAB_SESSION_KEY);
  } catch {
    // As above.
  }
}

/**
 * Stops the session an earlier page of this tab left running: one still remembered when a watch
 * page starts its own belongs to a page that went without stopping it (a reload, or iOS bringing
 * the home-screen app back, where the keepalive DELETE is lost), and would hold a transcoder.
 */
export function stopOrphan(): void {
  let url: string | null;
  try {
    url = sessionStorage.getItem(TAB_SESSION_KEY);
    sessionStorage.removeItem(TAB_SESSION_KEY);
  } catch {
    return;
  }
  if (url !== null) stopSession(url);
}
