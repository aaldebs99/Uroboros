import { z } from "@hono/zod-openapi";
import { StreamErrorKind, StreamVideoCodec, VodUnderWay } from "./streams.ts";

/**
 * Stream channels (docs/streams.md#channels): a pasted link checked before it is watched, and the
 * live channels a person saves, checked in the background so they hear when one goes live.
 */

/**
 * What a checked link is: a live stream, a scheduled one, a video on demand, a channel that isn't
 * live right now, a playlist or a channel page that isn't one, a stream in no codec the browser
 * plays, or a link that couldn't be checked.
 */
export const StreamCheckOutcome = z
  .enum(["live", "upcoming", "on_demand", "offline", "not_a_stream", "unsupported", "failed"])
  .openapi("StreamCheckOutcome");
export type StreamCheckOutcome = z.infer<typeof StreamCheckOutcome>;

/** A pasted link checked before it is watched (`POST /api/stream-checks`, then asked until done). */
export const StreamCheck = z
  .object({
    id: z.uuid(),
    url: z.string(),
    /** Null while it is being checked. */
    outcome: StreamCheckOutcome.nullable(),
    title: z.string().nullable(),
    thumbnailUrl: z.string().nullable(),
    /** When a scheduled stream starts. */
    releaseAt: z.iso.datetime().nullable(),
    /** The channel the link belongs to, when one was found: what saving it saves. */
    channel: z
      .object({
        name: z.string(),
        /** `twitch`, `youtube`, `kick`, or another site's host. */
        site: z.string(),
        /** The caller's saved channel it already is. */
        savedId: z.uuid().nullable(),
      })
      .nullable(),
    error: z
      .object({ kind: StreamErrorKind, message: z.string(), stderrTail: z.array(z.string()) })
      .nullable(),
  })
  .openapi("StreamCheck");
export type StreamCheck = z.infer<typeof StreamCheck>;

/** Whether a saved channel was live at its last check; unknown before the first. */
export const ChannelLiveState = z
  .enum(["unknown", "offline", "live", "upcoming"])
  .openapi("ChannelLiveState");
export type ChannelLiveState = z.infer<typeof ChannelLiveState>;

/** The background check rates offered, in minutes; the default is 5. */
export const LIVE_CHECK_CHOICES = [1, 2, 5, 10, 15, 30, 60] as const;
export const DEFAULT_LIVE_CHECK_MINUTES = 5;

/** How often a saved channel is checked in the background, in minutes; null never (only on asking). */
export const LiveCheckMinutes = z
  .number()
  .int()
  .min(1)
  .max(1440)
  .nullable()
  .openapi("LiveCheckMinutes");
export type LiveCheckMinutes = z.infer<typeof LiveCheckMinutes>;

const ChannelName = z.string().trim().min(1).max(200);

/** A live channel the caller saved. */
export const StreamChannel = z
  .object({
    id: z.uuid(),
    name: z.string(),
    site: z.string(),
    /** The link that plays it while it is live. */
    liveUrl: z.string(),
    checkMinutes: LiveCheckMinutes,
    /** Whether going live pushes a notification to the caller's devices (the bell lists it anyway). */
    notify: z.boolean(),
    /** Whether it shows at the top of the caller's Library while it is live. */
    showInLibrary: z.boolean(),
    live: z.object({
      state: ChannelLiveState,
      /** The live or scheduled broadcast's title. */
      title: z.string().nullable(),
      /**
       * The app's copy of the image its site shows of the broadcast, live or scheduled
       * (`/api/stream-channels/{id}/thumbnail`, a new address for each new image); null while none.
       */
      thumbnailUrl: z.string().nullable(),
      /** Since when it has been live, as far as the checks saw. */
      since: z.iso.datetime().nullable(),
      /** When a scheduled broadcast starts. */
      releaseAt: z.iso.datetime().nullable(),
      checkedAt: z.iso.datetime().nullable(),
    }),
    /**
     * Whether the caller's download of its broadcast is under way, as a stream's `vod` says:
     * Download VOD (its ⋮, or its stream's page) pastes its live link. Null when none is.
     */
    vod: VodUnderWay.nullable(),
    /** Background checks failed in a row, and the last one's error. */
    failures: z.number().int().nonnegative(),
    error: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("StreamChannel");
export type StreamChannel = z.infer<typeof StreamChannel>;

/** Save the channel a check found, under the name the caller gave it. */
export const NewStreamChannel = z
  .object({
    checkId: z.uuid(),
    name: ChannelName,
    checkMinutes: LiveCheckMinutes.default(DEFAULT_LIVE_CHECK_MINUTES),
    notify: z.boolean().default(true),
  })
  .openapi("NewStreamChannel");
export type NewStreamChannel = z.infer<typeof NewStreamChannel>;

/** Change a saved channel: only the fields given. */
export const StreamChannelEdit = z
  .object({
    name: ChannelName.optional(),
    checkMinutes: LiveCheckMinutes.optional(),
    notify: z.boolean().optional(),
    showInLibrary: z.boolean().optional(),
  })
  .openapi("StreamChannelEdit");
export type StreamChannelEdit = z.infer<typeof StreamChannelEdit>;

/** Watch a saved channel: the video codecs the browser decodes, as a stream's request says them. */
export const StreamWatch = z
  .object({ videoCodecs: z.array(StreamVideoCodec).max(3).default([]) })
  .openapi("StreamWatch");
export type StreamWatch = z.infer<typeof StreamWatch>;
