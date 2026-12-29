import type { ProbeResult } from "@uroboros/ytdlp";
import type { StreamQuality } from "@uroboros/contract";
import { toDownloadError } from "../downloads/errors.ts";
import type { StreamProbeJob } from "../downloads/queues.ts";
import { RequeueError } from "../jobs/errors.ts";
import { twitchAdsOf } from "../library/preferences.ts";
import { pullJobKey } from "../streams/keys.ts";
import {
  failView,
  linkToStream,
  markUpcoming,
  pendingStream,
  stopView,
  streamFor,
  viewAlive,
} from "../streams/link.ts";
import { isOffline } from "../streams/offline.ts";
import { allowedCodecs } from "../streams/plan.ts";
import type { WorkerDeps } from "./deps.ts";
import { askAndPlan, type Asked } from "./streamAsk.ts";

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

/** Until a scheduled stream is asked about again: its start, within 15 s to a minute. */
function untilNextAsk(releaseAt: Date | null): number {
  if (releaseAt === null) return UPCOMING_EVERY_MAX_MS;
  const left = releaseAt.getTime() - Date.now();
  return Math.min(UPCOMING_EVERY_MAX_MS, Math.max(UPCOMING_EVERY_MIN_MS, left));
}

/**
 * The view's link probed with its person's logins and decided (`askAndPlan`); a failure fails the
 * view (null).
 */
async function probeAndPlan(
  deps: WorkerDeps,
  view: ViewToProbe,
  allowed: Parameters<typeof askAndPlan>[2],
): Promise<Asked | null> {
  try {
    return await askAndPlan(
      deps,
      { userId: view.user_id, url: view.url, quality: view.quality, log: { viewId: view.id } },
      allowed,
    );
  } catch (err) {
    await failView(deps.db, view.id, offline(err) ?? toDownloadError(err));
    return null;
  }
}

async function decide(
  deps: WorkerDeps,
  view: ViewToProbe,
  planned: Asked,
  from: number | undefined,
): Promise<void> {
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
        streamFor(
          pendingStream(info as Video, outcome.mode, outcome.plan, view.quality, view.url),
          { id: view.id, userId: view.user_id },
          await twitchAdsOf(deps.db, view.user_id),
          from,
        ),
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
    if (planned !== null) await decide(deps, view, planned, job.data.from);
  };
}
