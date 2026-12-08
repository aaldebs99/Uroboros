import { z } from "@hono/zod-openapi";
import { APPLE_MIN_HOLD_BACK, MAX_HOLD_BACK } from "./playlist.ts";

/**
 * What a stream's playlist requests say (docs/streams.md "Low latency"): low latency, Apple's own
 * player and the hold-back its playback keeps, and a held request's part and piece; and the media
 * playlist URL a master names from them.
 */

/** A live stream's low latency, asked for: its pieces listed, a held request until the next. */
const latency = z
  .enum(["low"])
  .optional()
  .openapi({
    param: { name: "latency", in: "query" },
    description: "low: a live stream's low-latency playlist, its pieces listed as they come",
  });
/** Apple's own player (Safari, iPhones): its low-latency playlist plays at least 3 s behind. */
const player = z
  .enum(["native"])
  .optional()
  .openapi({
    param: { name: "player", in: "query" },
    description:
      "native: Apple's own player, whose low-latency playlist plays at least three part targets behind",
  });
const hls = (name: string, description: string) =>
  z.coerce
    .number()
    .int()
    .min(0)
    .max(10_000_000)
    .optional()
    .openapi({ param: { name, in: "query" }, description });
/**
 * Apple's player's hold-back, fixed for its playback by the master that named this URL: the
 * player stops for good on a playlist whose PART-HOLD-BACK changes (docs/streams.md).
 */
const holdBack = z.coerce
  .number()
  .min(APPLE_MIN_HOLD_BACK)
  .max(MAX_HOLD_BACK)
  .optional()
  .openapi({
    param: { name: "holdBack", in: "query" },
    description:
      "Apple's player: the hold-back (PART-HOLD-BACK, seconds) its master fixed for this playback",
  });
export const masterQuery = z.object({ latency, player });
export const mediaQuery = z.object({
  latency,
  player,
  holdBack,
  _HLS_msn: hls("_HLS_msn", "At low latency: hold the request until this part is stored"),
  _HLS_part: hls("_HLS_part", "At low latency: hold it until this piece of that part is"),
});

/**
 * The media playlist the master names: at low latency the low-latency one, Apple's own for its
 * player (`player=native`), with the hold-back its playback keeps (`holdBack`, a live stream's).
 */
export function mediaUrl(
  q: { latency?: "low" | undefined; player?: "native" | undefined },
  holdBack: number | null,
): string {
  if (q.latency !== "low") return "index.m3u8";
  if (q.player !== "native") return "index.m3u8?latency=low";
  const fixed = holdBack === null ? "" : `&holdBack=${holdBack.toFixed(3)}`;
  return `index.m3u8?latency=low&player=native${fixed}`;
}
