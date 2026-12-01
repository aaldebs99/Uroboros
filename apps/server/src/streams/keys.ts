import type { StreamQuality } from "@uroboros/contract";

/** A stream's keys (docs/streams.md): its pull's sharing key, its jobs' keys, its files. */

/**
 * A live stream is shared by everyone watching it at one quality; those skipping Twitch's ads share
 * an ad-free pull of their own (`|noads`, docs/streams.md "Twitch ads").
 */
export const liveStreamKey = (
  extractor: string,
  videoId: string,
  quality: StreamQuality,
  adFree = false,
): string =>
  ["stream", "live", extractor, videoId, quality].map(encodeURIComponent).join("|") +
  (adFree ? "|noads" : "");

/** A video on demand is one person's own, so their jumps move nobody else. */
export const onDemandStreamKey = (viewId: string): string => `stream|on_demand|${viewId}`;

export const probeJobKey = (viewId: string): string => `stream-probe|${viewId}`;
export const pullJobKey = (streamId: string): string => `stream|${streamId}`;

/** Every file of a stream sits under this prefix, trashed with its row. */
export const streamPrefix = (streamId: string): string => `.streams/${streamId}/`;
export const initKey = (streamId: string, period: number): string =>
  `${streamPrefix(streamId)}init-${String(period)}.mp4`;
export const segmentKey = (streamId: string, n: number): string =>
  `${streamPrefix(streamId)}seg-${String(n)}.m4s`;
/** A live part's piece: its low-latency partial segment `p` (docs/streams.md "Low latency"). */
export const partialKey = (streamId: string, n: number, p: number): string =>
  `${streamPrefix(streamId)}part-${String(n)}.${String(p)}.m4s`;
