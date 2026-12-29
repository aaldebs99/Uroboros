import { z } from "@hono/zod-openapi";
import { DOWNLOAD_ERROR_KINDS } from "./downloads.ts";
import { WebLink } from "./links.ts";

/**
 * Streams (docs/streams.md): a link watched while the server pulls it. A live stream follows its
 * live edge with a replay window, shared by everyone watching it; a video on demand is watched
 * start to finish without being saved, one pull per person. Nothing is kept once nobody watches.
 */

/**
 * A stream's quality: the best available (where every stream starts), the audio alone, or a
 * height the source offers (its shorter side, `1080` for 1080p), which the player's Quality menu
 * switches to while it plays (docs/streams.md "Switching quality"). Video is never encoded.
 */
export const StreamQuality = z
  .string()
  .regex(/^(best|audio|[1-9][0-9]{1,3})$/)
  .openapi("StreamQuality");
export type StreamQuality = z.infer<typeof StreamQuality>;

/**
 * A stream's video codec. Video is copied, never encoded: H.264, which every browser plays, or AV1
 * or VP9 (YouTube's only codecs above 1080p) for a browser that decodes them.
 */
export const StreamVideoCodec = z.enum(["h264", "av1", "vp9"]).openapi("StreamVideoCodec");
export type StreamVideoCodec = z.infer<typeof StreamVideoCodec>;

/** The video codecs a browser decodes smoothly at a height, as it says them. */
const VideoCodecs = z.array(StreamVideoCodec).max(3).default([]);

/** Start a stream of a link, at the best available: the player's Quality menu switches it. */
export const StreamRequest = z
  .object({
    url: WebLink,
    /**
     * The video codecs the browser decodes smoothly at 2160p. H.264 is taken whether it is said or
     * not; a video on demand takes AV1, then VP9, then H.264 of these.
     */
    videoCodecs: VideoCodecs,
    /** Where a video on demand starts, in seconds (one gone on with); a live stream ignores it. */
    from: z.number().min(0).optional(),
  })
  .openapi("StreamRequest");
export type StreamRequest = z.infer<typeof StreamRequest>;

/** Check a link before watching it, which then starts where it starts. */
export const StreamCheckRequest = StreamRequest.omit({ from: true }).openapi("StreamCheckRequest");
export type StreamCheckRequest = z.infer<typeof StreamCheckRequest>;

/** A height the source offers, at its highest frame rate, in the codecs a stream copies there. */
export const StreamOffer = z
  .object({
    height: z.number().int().positive(),
    fps: z.number().positive().nullable(),
    codecs: z.array(StreamVideoCodec).min(1),
  })
  .openapi("StreamOffer");
export type StreamOffer = z.infer<typeof StreamOffer>;

/**
 * Switch a stream's quality while it plays: a height it offers, in a codec of `videoCodecs` (what
 * the browser decodes smoothly at that height, H.264 always), or the audio alone. A video on
 * demand goes on from `at`, the second it plays now; a live stream from its live edge.
 */
export const StreamSwitch = z
  .object({
    quality: StreamQuality.refine((q) => q !== "best", "a height or audio"),
    videoCodecs: VideoCodecs,
    at: z.number().min(0).optional(),
  })
  .openapi("StreamSwitch");
export type StreamSwitch = z.infer<typeof StreamSwitch>;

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
 * live), `unsupported_stream` (no video at the quality picked in a codec the browser decodes) and
 * `lost` (its probe went missing).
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

/**
 * Whether a person's download of a live broadcast (Download VOD, on its stream's page or a live
 * channel's ⋮; docs/downloads.md "Live links") is under way: `downloading` while it is looked at,
 * queued or recorded, `waiting` while it waits for the broadcast to end.
 */
export const VodUnderWay = z.enum(["downloading", "waiting"]).openapi("VodUnderWay");
export type VodUnderWay = z.infer<typeof VodUnderWay>;

/** One person's stream: GET keeps it alive, DELETE leaves it. */
export const StreamView = z
  .object({
    id: z.uuid(),
    url: z.string(),
    /** What it plays: its stream's quality once linked (a height, `audio`, or `best`). */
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
    /**
     * The stream's video once the probe picked it, which another browser may not decode; null
     * for audio alone.
     */
    video: z
      .object({ codec: StreamVideoCodec, height: z.number().int().positive().nullable() })
      .nullable(),
    /** The pull the view watches, once linked: a live stream's switch moves it to another. */
    streamId: z.uuid().nullable(),
    /** What the Quality menu offers: the source's heights, tallest first, and the audio alone. */
    offers: z.object({ video: z.array(StreamOffer), audio: z.boolean() }),
    /** A live stream's switch waiting for its new pull's first part; the old one plays on. */
    switching: StreamQuality.nullable(),
    /** Why the last live switch failed, until the next. */
    switchError: z.string().nullable(),
    error: z
      .object({ kind: StreamErrorKind, message: z.string(), stderrTail: z.array(z.string()) })
      .nullable(),
    /** A live broadcast's: whether the caller's download of it is under way; null when none is. */
    vod: VodUnderWay.nullable(),
  })
  .openapi("StreamView");
export type StreamView = z.infer<typeof StreamView>;

/** Jump a video on demand to `at` seconds: its pull starts a new period there. */
export const StreamJump = z.object({ at: z.number().min(0) }).openapi("StreamJump");
export type StreamJump = z.infer<typeof StreamJump>;
