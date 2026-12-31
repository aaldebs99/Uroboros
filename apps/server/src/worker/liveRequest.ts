/**
 * A pasted live link (docs/downloads.md "Live links"). It is downloaded from its start when its
 * site keeps a VOD or rewind of it (Twitch, YouTube); otherwise it waits, `waiting`, for its
 * broadcast to end, looking again every `LIVE_CHECK_EVERY_MS` (and downloading from the start
 * after all should a VOD appear), then downloads the VOD: the video's own link (YouTube), or the
 * newest of its channel's VODs, begun with the broadcast (Twitch, Kick).
 */
import type { DownloadErrorKind } from "@uroboros/contract";
import { notFromStart, probe, YtDlpError, type ProbeResult, type VideoInfo } from "@uroboros/ytdlp";
import { publishDownloadEvent } from "../downloads/events.ts";
import { NO_COOKIES } from "../downloads/ownCopy.ts";
import { RequeueError } from "../jobs/errors.ts";
import { sendNotice } from "../notices/send.ts";
import { broadcastTitle } from "../streams/liveTitle.ts";
import { isOffline } from "../streams/offline.ts";
import type { WorkerDeps } from "./deps.ts";
import { ytdlpOptions } from "./probe.ts";

/** How often a live link waiting for its broadcast to end looks again. */
export const LIVE_CHECK_EVERY_MS = 5 * 60 * 1000;
/** A broadcast still on after this long is waited for no more. */
const MAX_WAIT_MS = 48 * 60 * 60 * 1000;
/** A VOD its site dates this much before the broadcast's start is still the broadcast's. */
const VOD_SLACK_S = 60;

/** Queues the video found (the probe's `queueVideo`). */
type Queue = (info: VideoInfo) => Promise<void>;

interface WaitingRequest {
  id: string;
  user_id: string;
  url: string;
  title: string | null;
  created_at: Date;
  live_since: Date | null;
}

/**
 * Where a channel's live link lists its broadcasts' VODs, newest first: Twitch's past broadcasts,
 * Kick's videos. Null for any other link, a video's own (YouTube's) included.
 */
export function vodListing(url: string): string | null {
  const twitch = /^https?:\/\/(?:www\.|m\.)?twitch\.tv\/(\w+)\/?(?:[?#].*)?$/i.exec(url)?.[1];
  if (twitch !== undefined) {
    return `https://www.twitch.tv/${twitch.toLowerCase()}/videos?filter=archives&sort=time`;
  }
  const kick = /^https?:\/\/(?:www\.)?kick\.com\/([\w-]+)\/?(?:[?#].*)?$/i.exec(url)?.[1];
  return kick === undefined ? null : `https://kick.com/${kick.toLowerCase()}/videos`;
}

/**
 * yt-dlp, asked for a live channel's broadcast from its start, answered with another of the
 * channel's videos: a finished one, published since the broadcast began (a highlight, say). Its
 * broadcast is on, without a VOD to fetch it from.
 */
export function wrongVod(url: string, info: ProbeResult): boolean {
  return info.kind === "video" && vodListing(url) !== null && info.liveStatus !== "is_live";
}

/**
 * A pasted live link that can't be fetched from its start: the request waits for its broadcast to
 * end (and its job goes back to the queue, so this throws), keeping the broadcast's own link and
 * when it began; a link no longer live is queued as it is.
 */
export async function waitForEnd(
  deps: WorkerDeps,
  req: { id: string; user_id: string; url: string },
  queue: Queue,
): Promise<void> {
  const info = await probe(req.url, ytdlpOptions(deps));
  if (info.kind !== "video") throw new Error("the live link is not a video any more");
  if (info.liveStatus !== "is_live") return queue(info);
  await deps.db
    .updateTable("download_requests")
    .set({
      state: "waiting",
      kind: "video",
      url: info.url ?? req.url,
      title: broadcastTitle(info),
      live_since: info.timestamp === null ? new Date() : new Date(info.timestamp * 1000),
      // A yes was for this look: those that wait for the end have no cookies, nor fail with any. A
      // toast that asked for one, while it waited out a rate limit, is over too.
      ...NO_COOKIES,
    })
    .where("id", "=", req.id)
    .execute();
  deps.logger.info({ requestId: req.id }, "live link can't be fetched from its start; waiting");
  await publishDownloadEvent(deps.db, { kind: "requests", userId: req.user_id });
  throw new RequeueError(LIVE_CHECK_EVERY_MS);
}

/** The waiting request fails, and its person hears why. */
async function failWaiting(
  deps: WorkerDeps,
  req: WaitingRequest,
  kind: DownloadErrorKind,
  message: string,
): Promise<void> {
  await deps.db
    .updateTable("download_requests")
    .set({ state: "failed", error_kind: kind, error_message: message })
    .where("id", "=", req.id)
    .execute();
  await publishDownloadEvent(deps.db, { kind: "requests", userId: req.user_id });
  await sendNotice(
    { db: deps.db, notify: deps.queues.notify },
    {
      userId: req.user_id,
      topic: "recordings",
      message: {
        title: "Broadcast not downloaded",
        body: `${req.title ?? req.url}: ${message}.`,
        path: "/downloads",
        tag: `live:${req.id}`,
      },
      urgency: "normal",
    },
  );
}

/** The newest VOD in `listing`, if it began with the broadcast (`since`, its start). */
async function newestVod(
  deps: WorkerDeps,
  listing: string,
  since: Date | null,
): Promise<VideoInfo | null> {
  const listed = await probe(listing, { ...ytdlpOptions(deps), extraArgs: ["--playlist-items=1"] });
  // Kick's entries smuggle what they know after a `#`; the link alone is the VOD's page.
  const url = listed.kind === "video" ? null : listed.entries[0]?.url?.split("#")[0];
  if (url === null || url === undefined || url === "") return null;
  const vod = await probe(url, ytdlpOptions(deps));
  if (vod.kind !== "video" || vod.timestamp === null) return null;
  const began = since === null ? 0 : since.getTime() / 1000 - VOD_SLACK_S;
  return vod.timestamp >= began ? vod : null;
}

const transient = (err: unknown) =>
  err instanceof YtDlpError && (err.kind === "network" || err.kind === "timed_out");

/**
 * A waiting request's next look (its probe job): still on, it waits on (throws); fetchable from its
 * start now, or over, it is queued; over without a VOD, or on for two days, it fails.
 */
export async function recheckLive(
  deps: WorkerDeps,
  req: WaitingRequest,
  queue: Queue,
): Promise<void> {
  if (Date.now() - req.created_at.getTime() > MAX_WAIT_MS) {
    return failWaiting(deps, req, "timed_out", "the broadcast was still live after two days");
  }
  let info: ProbeResult;
  try {
    info = await probe(req.url, { ...ytdlpOptions(deps), liveFromStart: true });
  } catch (err) {
    if (notFromStart(err) || transient(err)) throw new RequeueError(LIVE_CHECK_EVERY_MS);
    if (!isOffline(err)) throw err;
    // Over: a channel's link finds the broadcast's VOD among the channel's.
    const listing = vodListing(req.url);
    const vod = listing === null ? null : await newestVod(deps, listing, req.live_since);
    if (vod === null) return failWaiting(deps, req, "unavailable", "the broadcast left no VOD");
    return queued(deps, req, queue, vod);
  }
  if (info.kind !== "video") throw new Error("the live link is not a video any more");
  if (wrongVod(req.url, info)) throw new RequeueError(LIVE_CHECK_EVERY_MS);
  await queued(deps, req, queue, info);
}

/** Queues what was found, and tells the person's open pages the link waits no more. */
async function queued(deps: WorkerDeps, req: WaitingRequest, queue: Queue, info: VideoInfo) {
  await queue(info);
  await publishDownloadEvent(deps.db, { kind: "requests", userId: req.user_id });
}
