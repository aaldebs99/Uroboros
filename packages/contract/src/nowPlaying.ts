import { z } from "@hono/zod-openapi";

/**
 * What a person is playing (docs/library.md "Mini player"): the last playback to start on any of
 * their devices, which the others offer to go on with.
 */

/** Seconds into the video; 0 for a live stream, which is resumed at live. */
const Position = z.number().min(0);
const Duration = z.number().positive().nullable();
/** A browser, by an id it made up and keeps. */
const DeviceId = z.string().min(1).max(64);

/** `POST /api/me/playing`: playback started, of a library entry or through one of their streams. */
export const PlayingClaimBody = z
  .object({
    deviceId: DeviceId,
    source: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("item"), entryId: z.uuid() }),
      z.object({ kind: z.literal("stream"), viewId: z.uuid() }),
    ]),
    position: Position,
    duration: Duration,
  })
  .openapi("PlayingClaimBody");
export type PlayingClaimBody = z.infer<typeof PlayingClaimBody>;

/** The claim: what its device reports under, until another device's playback starts. */
export const PlayingClaim = z.object({ id: z.uuid() }).openapi("PlayingClaim");
export type PlayingClaim = z.infer<typeof PlayingClaim>;

/** `PUT /api/me/playing/{id}`: where it is; `paused` tells the person's other devices at once. */
export const PlayingPlaceBody = z
  .object({ position: Position, duration: Duration, paused: z.boolean().default(false) })
  .openapi("PlayingPlaceBody");
export type PlayingPlaceBody = z.input<typeof PlayingPlaceBody>;

export const NowPlaying = z
  .object({
    id: z.uuid(),
    deviceId: DeviceId,
    source: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("item"), entryId: z.uuid() }),
      /** A stream by its link: going on with it starts a new one. */
      z.object({ kind: z.literal("stream"), url: z.string(), live: z.boolean() }),
    ]),
    title: z.string(),
    thumbnailUrl: z.string().nullable(),
    position: Position,
    duration: Duration,
  })
  .openapi("NowPlaying");
export type NowPlaying = z.infer<typeof NowPlaying>;

/** `GET /api/me/playing`: null with nothing to go on with. */
export const NowPlayingAnswer = z
  .object({ playing: NowPlaying.nullable() })
  .openapi("NowPlayingAnswer");
export type NowPlayingAnswer = z.infer<typeof NowPlayingAnswer>;
