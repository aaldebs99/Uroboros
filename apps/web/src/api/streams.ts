import {
  StreamView,
  type StreamQuality,
  type StreamRequest,
  type StreamVideoCodec,
} from "@uroboros/contract";
import { useQuery } from "@tanstack/react-query";

import { smoothVideoCodecs } from "@/stream/videoCodecs";

import { ApiError, deleteJson, errorText, getJson, postJson, useInfo } from "./client";

/** Streams (docs/streams.md): start one, follow it, jump it, switch its quality, leave it. */

export const streamKey = (id: string) => ["api", "streams", id] as const;

/**
 * How often to look while a stream gets ready (a quarter second, so it plays the moment its first
 * part is there), and to keep a playing one watched.
 */
const WAITING_POLL_MS = 250;
const ALIVE_PING_MS = 20_000;
/**
 * How often while a video on demand's pull runs, far ahead of playback: so its timeline shades what
 * is pulled, and a spot pulled since seeks there rather than jumping.
 */
const PULLING_POLL_MS = 2000;

/**
 * How often a stream's page asks about it, as `view` stands: often while it gets ready, and while
 * `fast` (a jump's or a switch's, until it plays); a video on demand while its pull runs; a playing
 * one otherwise only to keep it watched; one that is over, never.
 */
type Polled = Pick<StreamView, "state" | "mode"> & Partial<Pick<StreamView, "switching">>;

/** Whether a playing stream waits on something: `fast`, or a live switch, however it began. */
const waitingOn = (view: Polled, fast: boolean) => fast || (view.switching ?? null) !== null;

export function pollIntervalOf(view: Polled | undefined, fast: boolean): number | false {
  switch (view?.state) {
    case "running":
      if (waitingOn(view, fast)) return WAITING_POLL_MS;
      return view.mode === "on_demand" ? PULLING_POLL_MS : ALIVE_PING_MS;
    case "ended":
      return fast ? WAITING_POLL_MS : ALIVE_PING_MS;
    case "probing":
    case "upcoming":
    case "queued":
    case "starting":
      return WAITING_POLL_MS;
    case "failed":
    case "stopped":
    case undefined:
      return false;
  }
}

/**
 * Starts a stream of `url` at the best available, saying which video codecs beyond H.264 this
 * browser decodes smoothly at 2160p, so a video on demand can come in AV1 or VP9 (YouTube's only
 * codecs above 1080p). `from` starts a video on demand there, one gone on with.
 */
export async function startStream(body: Pick<StreamRequest, "url" | "from">) {
  const videoCodecs = await smoothVideoCodecs("best");
  return postJson("/api/streams", StreamView, { ...body, videoCodecs });
}

export const jumpStream = (id: string, at: number) =>
  postJson(`/api/streams/${id}/jump`, StreamView, { at });

/**
 * Switches a stream's quality (docs/streams.md "Switching quality"), saying what this browser
 * decodes smoothly at that height; a video on demand goes on from `at`.
 */
export const switchStreamQuality = (
  id: string,
  body: { quality: StreamQuality; videoCodecs: StreamVideoCodec[]; at?: number },
) => postJson(`/api/streams/${id}/quality`, StreamView, body);

/**
 * A stream's state: polled while it gets ready (and a video on demand's while its pull runs), then
 * pinged so the server keeps pulling it, in the background too (a paused stream in another tab
 * still holds its place). `fast` polls a playing one as often as a starting one (after a jump,
 * until its period plays). Without `follow` it reads what another asks for: a stream's page, whose
 * player does the asking.
 */
export function useStream(
  id: string,
  { fast = false, follow = true }: { fast?: boolean; follow?: boolean } = {},
) {
  return useQuery({
    queryKey: streamKey(id),
    queryFn: ({ signal }) => getJson(`/api/streams/${id}`, StreamView, { signal }),
    retry: false,
    refetchIntervalInBackground: true,
    refetchInterval: (query) => (follow ? pollIntervalOf(query.state.data, fast) : false),
  });
}

/**
 * Leaves a stream; `keepalive` lets it out as the page goes away. Failures don't matter: a stream
 * nobody asks about stops itself within a couple of minutes.
 */
export function leaveStream(id: string): void {
  void deleteJson(`/api/streams/${id}`, { keepalive: true }).catch(() => undefined);
}

/**
 * What to tell a person when a stream won't start: the limit of streams at once said as such, with
 * the server's number (`most`, from `GET /api/info`) once it has said it.
 */
export function streamErrorText(error: unknown, most: number | undefined): string {
  if (error instanceof ApiError && error.status === 429) {
    return most === undefined
      ? "You're already watching as many streams as you can at once: close one to start another."
      : `You're already watching ${String(most)} streams: close one to start another.`;
  }
  return errorText(error);
}

/** `streamErrorText` with the server's limit of streams at once (`GET /api/info`). */
export function useStreamErrorText(): (error: unknown) => string {
  const most = useInfo().data?.maxStreamsPerUser;
  return (error) => streamErrorText(error, most);
}
