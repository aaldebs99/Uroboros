import { StreamView, type StreamQuality, type StreamRequest } from "@uroboros/contract";
import { useQuery } from "@tanstack/react-query";

import { ApiError, deleteJson, errorText, getJson, postJson } from "./client";

/** Streams (docs/streams.md): start one, follow it, jump it, leave it. */

export const streamKey = (id: string) => ["api", "streams", id] as const;

/** How often to look while a stream gets ready, and to keep a playing one watched. */
const WAITING_POLL_MS = 1000;
const ALIVE_PING_MS = 20_000;

/** The quality a stream starts at unless picked: the Stream dialog's first, and the palette's. */
export const DEFAULT_STREAM_QUALITY: StreamQuality = "1080";

export const startStream = (body: StreamRequest) => postJson("/api/streams", StreamView, body);

export const jumpStream = (id: string, at: number) =>
  postJson(`/api/streams/${id}/jump`, StreamView, { at });

/**
 * A stream's state: polled while it gets ready, then pinged so the server keeps pulling it, in the
 * background too (a paused stream in another tab still holds its place). `fast` polls a playing
 * one as often as a starting one (after a jump, until its period plays).
 */
export function useStream(id: string, { fast = false }: { fast?: boolean } = {}) {
  return useQuery({
    queryKey: streamKey(id),
    queryFn: ({ signal }) => getJson(`/api/streams/${id}`, StreamView, { signal }),
    retry: false,
    refetchIntervalInBackground: true,
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      if (state === "running" || state === "ended") return fast ? WAITING_POLL_MS : ALIVE_PING_MS;
      if (
        state === "probing" ||
        state === "upcoming" ||
        state === "queued" ||
        state === "starting"
      ) {
        return WAITING_POLL_MS;
      }
      return false;
    },
  });
}

/**
 * Leaves a stream; `keepalive` lets it out as the page goes away. Failures don't matter: a stream
 * nobody asks about stops itself within a couple of minutes.
 */
export function leaveStream(id: string): void {
  void deleteJson(`/api/streams/${id}`, { keepalive: true }).catch(() => undefined);
}

/** What to tell a person when a stream won't start: the three-at-once limit said as such. */
export function streamErrorText(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) {
    return "You're already watching 3 streams: close one to start another.";
  }
  return errorText(error);
}
