import type { StreamVideoCodec } from "@uroboros/contract";
import type { StreamReplay } from "@uroboros/ytdlp";
import { ApiError } from "../api/errors.ts";
import type { DownloadContext } from "../downloads/dispatch.ts";
import { twitchAdsOf } from "../library/preferences.ts";
import type { CheckRow } from "./checks.ts";
import { probeJobKey, pullJobKey } from "./keys.ts";
import { linkToStream, type PendingStream, streamFor } from "./link.ts";
import { createView, liveViewCount } from "./views.ts";

/**
 * Starting a person's view of a stream (docs/streams.md): from a link, probed first, or from a
 * link they checked (docs/streams.md#checking-a-link), linked to the pull the check found at once.
 */

export interface StartRequest {
  url: string;
  videoCodecs: StreamVideoCodec[];
  /** Where a video on demand starts, in seconds: its beginning by default. */
  from?: number | undefined;
}

/**
 * 429 once the person watches as many streams as they may at once (`UROBOROS_MAX_STREAMS_PER_USER`):
 * each holds a pull, which takes bandwidth and storage.
 */
async function underLimit(ctx: DownloadContext, userId: string): Promise<void> {
  const most = ctx.limits.maxStreamsPerUser;
  if ((await liveViewCount(ctx.db, userId)) >= most) {
    throw new ApiError("too_many_requests", `you can watch ${String(most)} streams at once`);
  }
}

/** A new view of a link, at the best available, its probe queued; returns its id. */
export async function startView(
  ctx: DownloadContext,
  userId: string,
  req: StartRequest,
): Promise<string> {
  await underLimit(ctx, userId);
  const id = await createView(ctx.db, userId, req.url);
  await ctx.queues.probe.add(
    "stream",
    {
      viewId: id,
      videoCodecs: req.videoCodecs,
      ...(req.from === undefined ? {} : { from: req.from }),
    },
    { key: probeJobKey(id) },
  );
  return id;
}

/**
 * A new view of a checked link: a live stream or a video on demand links to the pull the check
 * found and starts it with yt-dlp's answer, asking the site nothing more; a scheduled one waits as
 * any view does. 409 for a link with nothing to watch.
 */
export async function watchChecked(
  ctx: DownloadContext,
  userId: string,
  check: CheckRow,
): Promise<string> {
  const request = { url: check.url, videoCodecs: check.video_codecs as StreamVideoCodec[] };
  if (check.outcome === "upcoming") return startView(ctx, userId, request);
  const pending = check.pending as PendingStream | null;
  if ((check.outcome !== "live" && check.outcome !== "on_demand") || pending === null) {
    throw new ApiError("conflict", "this link has no stream to watch");
  }
  await underLimit(ctx, userId);
  const id = await createView(ctx.db, userId, check.url);
  const twitchAds = await twitchAdsOf(ctx.db, userId);
  const streamId = await linkToStream(ctx.db, id, streamFor(pending, { id, userId }, twitchAds));
  const replay = check.replay as StreamReplay | null;
  // A live pull already running for the key absorbs this; a new one loads the answer while fresh.
  await ctx.queues.stream.add(
    "stream",
    { streamId, ...(replay === null ? {} : { replay }) },
    { key: pullJobKey(streamId) },
  );
  return id;
}
