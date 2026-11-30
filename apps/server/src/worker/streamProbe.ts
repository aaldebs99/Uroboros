import { probe, type ProbeResult, streamReplay, type StreamReplay } from "@uroboros/ytdlp";
import type { StreamQuality, StreamVideoCodec } from "@uroboros/contract";
import { toDownloadError } from "../downloads/errors.ts";
import type { StreamProbeJob } from "../downloads/queues.ts";
import { RequeueError } from "../jobs/errors.ts";
import { liveStreamKey, onDemandStreamKey, pullJobKey } from "../streams/keys.ts";
import {
  failView,
  linkToStream,
  markUpcoming,
  stopView,
  viewAlive,
  type NewStream,
} from "../streams/link.ts";
import { isOffline } from "../streams/offline.ts";
import {
  allowedCodecs,
  planStream,
  videoCodecOf,
  type StreamOutcome,
  type StreamPlan,
} from "../streams/plan.ts";
import type { WorkerDeps } from "./deps.ts";
import { withLoginsOf } from "./logins.ts";
import { ytdlpOptions } from "./probe.ts";

/** A stream link's probe (docs/streams.md): what it is, and the pull its view watches. */

/** How often a scheduled stream is asked about again, at most and at least. */
const UPCOMING_EVERY_MAX_MS = 60_000;
const UPCOMING_EVERY_MIN_MS = 15_000;

type Video = Extract<ProbeResult, { kind: "video" }>;
interface ViewToProbe {
  id: string;
  user_id: string;
  url: string;
  quality: StreamQuality;
}

/** A channel that isn't live right now, said plainly; null for any other failure. */
function offline(err: unknown) {
  if (!isOffline(err)) return null;
  return {
    kind: "not_a_stream" as const,
    message: "This channel isn't live right now.",
    stderrTail: err.stderrTail,
  };
}

interface Probed {
  info: ProbeResult;
  /** yt-dlp's answer kept for the pull, when it picked formats. */
  replay: StreamReplay | null;
}

/**
 * The view's link probed with its person's logins, for the video codecs its browser decodes; a
 * failure fails the view (null).
 */
async function probeView(
  deps: WorkerDeps,
  view: ViewToProbe,
  videoCodecs: readonly StreamVideoCodec[],
): Promise<Probed | null> {
  const began = Date.now();
  let replay: StreamReplay | null = null;
  try {
    const info = await probe(view.url, {
      ...ytdlpOptions(await withLoginsOf(deps, view.user_id)),
      stream: { quality: view.quality, videoCodecs },
      onAnswer: (raw) => {
        replay = streamReplay(raw);
      },
    });
    deps.logger.info({ viewId: view.id, ms: Date.now() - began }, "a stream's probe answered");
    return { info, replay };
  } catch (err) {
    deps.logger.info({ err, viewId: view.id }, "a stream's probe failed");
    await failView(deps.db, view.id, offline(err) ?? toDownloadError(err));
    return null;
  }
}

/** The pull a view watches: shared by a live stream's key, a video on demand's own. */
function newStream(
  view: ViewToProbe,
  info: Video,
  mode: "live" | "on_demand",
  plan: StreamPlan,
): NewStream {
  // The formats (and captions) carry signed URLs that expire: Save needs none of them.
  const { formats: _formats, subtitles: _subs, automaticCaptions: _captions, ...kept } = info;
  const extractor = info.extractor ?? "generic";
  return {
    key:
      mode === "live"
        ? liveStreamKey(extractor, info.id, view.quality)
        : onDemandStreamKey(view.id),
    mode,
    quality: view.quality,
    url: info.url ?? view.url,
    extractor,
    videoId: info.id,
    title: info.title,
    channel: info.channel ?? info.uploader,
    thumbnailUrl: info.thumbnail,
    duration: mode === "on_demand" ? info.duration : null,
    info: kept,
    plan,
    startedBy: view.user_id,
  };
}

/** Until a scheduled stream is asked about again: its start, within 15 s to a minute. */
function untilNextAsk(releaseAt: Date | null): number {
  if (releaseAt === null) return UPCOMING_EVERY_MAX_MS;
  const left = releaseAt.getTime() - Date.now();
  return Math.min(UPCOMING_EVERY_MAX_MS, Math.max(UPCOMING_EVERY_MIN_MS, left));
}

interface Planned extends Probed {
  outcome: StreamOutcome;
}

/**
 * The view's link probed and decided. A live stream is H.264, shared by everyone at its quality
 * whatever their browsers decode and pulled over MPEG-TS, which carries nothing else: one that
 * picked AV1 or VP9 is asked again for H.264 alone.
 */
async function probeAndPlan(
  deps: WorkerDeps,
  view: ViewToProbe,
  allowed: readonly StreamVideoCodec[],
): Promise<Planned | null> {
  const probed = await probeView(deps, view, allowed);
  if (probed === null) return null;
  const outcome = planStream(probed.info, view.quality, allowed);
  const otherLive =
    outcome.kind === "stream" &&
    outcome.mode === "live" &&
    (videoCodecOf(outcome.plan.codecs) ?? "h264") !== "h264";
  if (!otherLive) return { ...probed, outcome };
  const again = await probeView(deps, view, ["h264"]);
  return again === null
    ? null
    : { ...again, outcome: planStream(again.info, view.quality, ["h264"]) };
}

async function decide(deps: WorkerDeps, view: ViewToProbe, planned: Planned): Promise<void> {
  const { info, replay, outcome } = planned;
  switch (outcome.kind) {
    case "not_a_stream":
      await failView(deps.db, view.id, {
        kind: "not_a_stream",
        message: "This link is a playlist or a channel that isn't live: open one of its videos.",
      });
      return;
    case "unsupported":
      await failView(deps.db, view.id, { kind: "unsupported_stream", message: outcome.message });
      return;
    case "upcoming":
      await markUpcoming(deps.db, view.id, {
        releaseAt: outcome.releaseAt,
        title: info.title,
        thumbnailUrl: info.thumbnail,
      });
      throw new RequeueError(untilNextAsk(outcome.releaseAt));
    case "stream": {
      const streamId = await linkToStream(
        deps.db,
        view.id,
        newStream(view, info as Video, outcome.mode, outcome.plan),
      );
      // A live pull already running for the key absorbs this; a new one loads the answer.
      await deps.queues.stream.add(
        "stream",
        { streamId, ...(replay === null ? {} : { replay }) },
        { key: pullJobKey(streamId) },
      );
      return;
    }
  }
}

/**
 * Probes a person's stream link and links their view to the pull it watches, or waits for a
 * scheduled stream (the job comes back within a minute while the view is watched), or fails it.
 */
export function streamProbeProcessor(deps: WorkerDeps) {
  return async (job: { data: StreamProbeJob }): Promise<void> => {
    const view = await deps.db
      .selectFrom("stream_views")
      .select(["id", "user_id", "url", "quality", "state"])
      .where("id", "=", job.data.viewId)
      .executeTakeFirst();
    if (view === undefined || (view.state !== "probing" && view.state !== "upcoming")) return;
    if (!(await viewAlive(deps.db, view.id))) {
      await stopView(deps.db, view.id);
      return;
    }
    const planned = await probeAndPlan(deps, view, allowedCodecs(job.data.videoCodecs));
    if (planned !== null) await decide(deps, view, planned);
  };
}
