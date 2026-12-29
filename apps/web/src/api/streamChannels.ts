import {
  type NewStreamChannel,
  StreamChannel,
  type StreamChannelEdit,
  StreamCheck,
  type StreamCheckRequest,
  StreamView,
} from "@uroboros/contract";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { z } from "zod";

import { smoothVideoCodecs } from "@/stream/videoCodecs";

import { deleteJson, getJson, patchJson, postJson, postNoContent } from "./client";

/** Stream channels (docs/streams.md#channels): links checked before they are watched, and saved channels. */

export const streamChannelsKey = ["api", "stream-channels"] as const;

/**
 * Asks for the saved channels again as a download or a request moves on, so a live channel's
 * Download VOD grays out or comes back (its `vod`): only while one of them is live, as nothing
 * else in the list can change with a download.
 */
export function refreshLiveChannels(client: QueryClient): void {
  const channels = client.getQueryData<StreamChannel[]>(streamChannelsKey);
  if (channels?.some((ch) => ch.live.state === "live") === true) {
    void client.invalidateQueries({ queryKey: streamChannelsKey });
  }
}
const checkKey = (id: string) => ["api", "stream-checks", id] as const;

/** How often a link's check is asked about while it runs: a quarter second, as a stream starting is. */
const CHECKING_POLL_MS = 250;

/**
 * Checks a link before watching it, saying which video codecs this browser decodes smoothly at
 * 2160p, as starting a stream (at the best available) does.
 */
export async function checkStream(body: Pick<StreamCheckRequest, "url">) {
  const videoCodecs = await smoothVideoCodecs("best");
  return postJson("/api/stream-checks", StreamCheck, { ...body, videoCodecs });
}

/** A link's check, asked about until it says what the link is. */
export function useStreamCheck(id: string) {
  return useQuery({
    queryKey: checkKey(id),
    queryFn: ({ signal }) => getJson(`/api/stream-checks/${id}`, StreamCheck, { signal }),
    retry: false,
    refetchInterval: (query) =>
      query.state.data === undefined || query.state.data.outcome === null
        ? CHECKING_POLL_MS
        : false,
  });
}

/** Watches a checked link: its stream starts without asking the site again. */
export const watchCheck = (id: string) =>
  postJson(`/api/stream-checks/${id}/watch`, StreamView, {});

/** Saves the channel a checked link belongs to. */
export const saveChannel = (
  body: Partial<NewStreamChannel> & Pick<NewStreamChannel, "checkId" | "name">,
) => postJson("/api/stream-channels", StreamChannel, body);

/**
 * The caller's saved channels, those live first; refreshed as their checks change what they say.
 * Until `enabled`, it asks for nothing.
 */
export function useStreamChannels(enabled = true) {
  return useQuery({
    queryKey: streamChannelsKey,
    queryFn: ({ signal }) => getJson("/api/stream-channels", z.array(StreamChannel), { signal }),
    enabled,
  });
}

export const editChannel = (id: string, body: StreamChannelEdit) =>
  patchJson(`/api/stream-channels/${id}`, StreamChannel, body);

export const removeChannel = (id: string) => deleteJson(`/api/stream-channels/${id}`);

/**
 * Asks for the caller's channels never checked in the background to be checked, unless checked in
 * the last 5 minutes: they are looking. Their list hears as each check is done.
 */
export const refreshChannels = () => postNoContent("/api/stream-channels/refresh");

/** Checks a channel now; its list hears when the check is done. */
export const checkChannelNow = (id: string) => postNoContent(`/api/stream-channels/${id}/check`);

/**
 * Watches a saved channel at its live link, at the best available: the stream's page says if it
 * isn't live.
 */
export async function watchChannel(id: string) {
  const videoCodecs = await smoothVideoCodecs("best");
  return postJson(`/api/stream-channels/${id}/watch`, StreamView, { videoCodecs });
}
