import { z } from "@hono/zod-openapi";
import { DOWNLOAD_ERROR_KINDS } from "./downloads.ts";
import { WebLink } from "./links.ts";

/**
 * Streams (docs/streams.md): a link watched while the server pulls it. A live stream follows its
 * live edge with a replay window, shared by everyone watching it; a video on demand is watched
 * start to finish without being saved, one pull per person. Nothing is kept once nobody watches.
 */

/** What a person picks: the highest video height (H.264, never encoded), or the audio alone. */
export const StreamQuality = z
  .enum(["best", "1080", "720", "480", "audio"])
  .openapi("StreamQuality");
export type StreamQuality = z.infer<typeof StreamQuality>;

export const StreamRequest = z
  .object({
    url: WebLink,
    quality: StreamQuality.default("best"),
  })
  .openapi("StreamRequest");
export type StreamRequest = z.infer<typeof StreamRequest>;

/** A live stream, followed at its live edge; or a video on demand, watched start to finish. */
export const StreamMode = z.enum(["live", "on_demand"]).openapi("StreamMode");
export type StreamMode = z.infer<typeof StreamMode>;

/**
 * Where a person's stream is: its link being probed, a scheduled stream waiting to start, its
 * pull queued, starting or running, the source ended (its parts still there to watch), stopped,
 * or failed.
 */
export const StreamState = z
  .enum(["probing", "upcoming", "queued", "starting", "running", "ended", "stopped", "failed"])
  .openapi("StreamState");
export type StreamState = z.infer<typeof StreamState>;

/**
 * Why a stream failed: a download's kinds, plus `not_a_stream` (a playlist or channel that isn't
 * live), `unsupported_stream` (no H.264 at the quality picked) and `lost` (its probe went missing).
 */
export const STREAM_ERROR_KINDS = [
  ...DOWNLOAD_ERROR_KINDS,
  "not_a_stream",
  "unsupported_stream",
  "lost",
] as const;
export const StreamErrorKind = z.enum(STREAM_ERROR_KINDS).openapi("StreamErrorKind");
export type StreamErrorKind = z.infer<typeof StreamErrorKind>;

/** Seconds on the stream's timeline. */
const Span = z.object({ startS: z.number(), endS: z.number() });

/** One person's stream: GET keeps it alive, DELETE leaves it. */
export const StreamView = z
  .object({
    id: z.uuid(),
    url: z.string(),
    quality: StreamQuality,
    state: StreamState,
    /** Null until the probe says. */
    mode: StreamMode.nullable(),
    title: z.string().nullable(),
    channel: z.string().nullable(),
    thumbnailUrl: z.string().nullable(),
    /** When a scheduled stream starts (upcoming). */
    releaseAt: z.iso.datetime().nullable(),
    /** A video on demand's length in seconds. */
    duration: z.number().nullable(),
    /**
     * A video on demand's current period: a jump starts a new one where it lands. Its parts start
     * at `startS`, the keyframe at or before `fromS`, where it plays from (a jump's spot, whose
     * audio starts there).
     */
    period: z.object({ n: z.number().int(), startS: z.number(), fromS: z.number() }).nullable(),
    /** What has been pulled and is still kept: a jump's period from where it plays from. */
    pulled: Span.nullable(),
    /** How many people are watching the stream (a live one is shared). */
    viewers: z.number().int(),
    /** The stream's multivariant playlist, once its first part is stored. */
    masterUrl: z.string().nullable(),
    error: z
      .object({ kind: StreamErrorKind, message: z.string(), stderrTail: z.array(z.string()) })
      .nullable(),
  })
  .openapi("StreamView");
export type StreamView = z.infer<typeof StreamView>;

/** Jump a video on demand to `at` seconds: its pull starts a new period there. */
export const StreamJump = z.object({ at: z.number().min(0) }).openapi("StreamJump");
export type StreamJump = z.infer<typeof StreamJump>;
