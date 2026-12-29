import {
  NowPlayingAnswer,
  PlayingClaim,
  type PlayingClaimBody,
  type PlayingPlaceBody,
} from "@uroboros/contract";
import { useQuery } from "@tanstack/react-query";

import { deleteJson, getJson, postJson, putNoContent } from "./client";

/** What the person is playing, on any of their devices (docs/library.md "Mini player"). */

export const playingKey = ["api", "me", "playing"] as const;

export const getPlaying = (signal?: AbortSignal) =>
  getJson("/api/me/playing", NowPlayingAnswer, signal === undefined ? {} : { signal }).then(
    (a) => a.playing,
  );

/** What to offer to go on with; the live events fetch it again as it changes. */
export function usePlaying(enabled: boolean) {
  return useQuery({
    queryKey: playingKey,
    queryFn: ({ signal }) => getPlaying(signal),
    enabled,
    // Not on every page's mount or focus: the live events say when it moved.
    staleTime: Infinity,
  });
}

/** Playback started here: what the person's other devices offer from now on. */
export const claimPlaying = (body: PlayingClaimBody) =>
  postJson("/api/me/playing", PlayingClaim, body).then((c) => c.id);

/** Where it is; it goes out even as the page closes. 404 once another device's playback started. */
export const placePlaying = (id: string, place: PlayingPlaceBody) =>
  putNoContent(`/api/me/playing/${id}`, place, { keepalive: true });

/** Closed or finished: no device offers it any more. */
export const clearPlaying = (id: string) =>
  deleteJson(`/api/me/playing/${id}`, { keepalive: true });
