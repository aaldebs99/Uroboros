import { randomUUID } from "node:crypto";
import { probe, YtDlpError } from "@uroboros/ytdlp";
import { sql } from "kysely";
import type { StreamPullJob } from "../downloads/queues.ts";
import { RequeueError } from "../jobs/errors.ts";
import { planStream, type StreamPlan } from "../streams/plan.ts";
import { isOffline } from "../streams/offline.ts";
import { clearStream, stopIfUnwatched } from "../streams/stop.ts";
import { streamWatched } from "../streams/views.ts";
import type { WorkerDeps } from "./deps.ts";
import { withLoginsOf } from "./logins.ts";
import { ytdlpOptions } from "./probe.ts";
import {
  runPull,
  type PullStream,
  type RunContext,
  type RunResult,
  type RunStart,
} from "./streamRun.ts";
import { StreamWriter } from "./streamWriter.ts";

/**
 * A stream's pull (docs/streams.md): the `stream` queue's job runs it while anyone watches. A
 * live stream that drops is started again on its timeline while yt-dlp says it is still live; a
 * video on demand goes on where it got to, or starts again where a jump lands. Three runs in a
 * row that store nothing fail it; nobody watching stops it and deletes its parts.
 */

export interface StreamTimings {
  /** How often a run looks whether it is still watched, still sending, not jumped. */
  checkMs: number;
  /** A run that sends nothing this long has stalled. */
  watchdogMs: number;
  /** Waits before starting a run again, by the failures in a row so far. */
  restartDelaysMs: number[];
  /** How long a dropped part is kept for players still holding a playlist naming it. */
  evictGraceMs: number;
  /** How long a write keeps trying against a store out of reach, before the run breaks. */
  storeRetryMs: number;
  /** Its first wait between tries, each next twice the last up to 8 s. */
  storeRetryFirstMs: number;
  /** The shortest part, in seconds. */
  target: number;
  /**
   * A video on demand's first part in a period, in seconds, each next twice the last until
   * `target`: it plays sooner, and the pull, faster than playback, keeps ahead of it.
   */
  rampFrom: number;
}

export const DEFAULT_STREAM_TIMINGS: StreamTimings = {
  checkMs: 2000,
  watchdogMs: 30_000,
  restartDelaysMs: [2000, 5000, 15_000],
  evictGraceMs: 60_000,
  storeRetryMs: 60_000,
  storeRetryFirstMs: 500,
  target: 6,
  rampFrom: 1,
};

/** Runs in a row that store nothing before the stream fails. */
const MAX_FAILURES = 3;
const PULLABLE = new Set(["queued", "starting", "running"]);

class ShutdownCut extends Error {}

interface PullJob {
  data: StreamPullJob;
  signal: AbortSignal;
}

type Step = { next: RunStart; failures: number } | "done";

const setState = (deps: WorkerDeps, id: string, set: Record<string, unknown>) =>
  deps.db.updateTable("streams").set(set).where("id", "=", id).execute();

/** Waits `ms`, unless the replica stops first (false). */
function pause(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Whether yt-dlp says the live stream is still on (`unknown` when it couldn't say). */
async function liveStatus(ctx: RunContext): Promise<"live" | "over" | "unknown"> {
  const { deps, stream } = ctx;
  try {
    const who = stream.startedBy === null ? deps : await withLoginsOf(deps, stream.startedBy);
    const info = await probe(stream.url, {
      ...ytdlpOptions(who),
      stream: { quality: stream.quality, videoCodecs: ["h264"] },
    });
    const outcome = planStream(info, stream.quality, ["h264"]);
    return outcome.kind === "stream" && outcome.mode === "live" ? "live" : "over";
  } catch (err) {
    // A channel that went offline makes yt-dlp fail rather than answer: its broadcast is over.
    if (isOffline(err)) return "over";
    deps.logger.info(
      { err, streamId: stream.id },
      "could not ask whether a live stream is still on",
    );
    return "unknown";
  }
}

/**
 * How the pull goes on after a break, or as it starts with parts already stored: a live one on its
 * timeline; a video on demand where it got to, unless a jump asked for since is still to be made
 * (no pull ran when it came, or its first run broke before a part).
 */
function goOn(ctx: RunContext, wanted: number): RunStart {
  if (ctx.stream.mode === "live") {
    return { kind: "restart", from: 0, offset: ctx.writer.end, wanted };
  }
  if (ctx.writer.answers !== wanted) return { kind: "jump", from: wanted, offset: 0, wanted };
  return { kind: "resume", from: ctx.writer.periodEnd, offset: 0, wanted };
}

const failureMessage = (result: RunResult): string => {
  if (result.end === "stalled") return "the stream stopped sending";
  if (result.error instanceof YtDlpError || result.error instanceof Error)
    return result.error.message;
  return "the stream failed";
};

/** After a run that broke (or a live one that ended while still on): try again, or fail. */
async function retry(
  ctx: RunContext,
  result: RunResult,
  failures: number,
  wanted: number,
  timings: StreamTimings,
): Promise<Step> {
  const count = result.stored > 0 ? 0 : failures + 1;
  if (count >= MAX_FAILURES) {
    await setState(ctx.deps, ctx.stream.id, {
      state: "failed",
      error_message: failureMessage(result),
      stopped_at: new Date(),
    });
    return "done";
  }
  const delay = timings.restartDelaysMs[Math.min(count, timings.restartDelaysMs.length - 1)] ?? 0;
  if (!(await pause(delay, ctx.shutdown))) throw await requeue(ctx);
  if (!(await streamWatched(ctx.deps.db, ctx.stream.id))) return stopOrGoOn(ctx, wanted, count);
  return { next: goOn(ctx, wanted), failures: count };
}

/**
 * Back to the queue for another replica, as it was: no failure, nothing spent. A stream with parts
 * stays running, so its pages keep their players while the pull moves; one without goes back to
 * queued.
 */
async function requeue(ctx: RunContext): Promise<RequeueError> {
  await setState(ctx.deps, ctx.stream.id, {
    state: sql`CASE WHEN state = 'running' THEN 'running' ELSE 'queued' END`,
  });
  return new RequeueError(1000);
}

/** Nobody watches: stop and delete the parts, unless someone came back meanwhile. */
async function stopOrGoOn(ctx: RunContext, wanted: number, failures: number): Promise<Step> {
  if (!(await stopIfUnwatched(ctx.deps.db, ctx.stream.id)))
    return { next: goOn(ctx, wanted), failures };
  await clearStream(ctx.deps, ctx.stream.id);
  return "done";
}

/**
 * Where a jump goes, read again with the quality and plan a switch may have changed too, which the
 * next run pulls at.
 */
async function wantedNow(ctx: RunContext): Promise<number> {
  const row = await ctx.deps.db
    .selectFrom("streams")
    .select(["wanted_from", "quality", "plan"])
    .where("id", "=", ctx.stream.id)
    .executeTakeFirst();
  if (row === undefined) return 0;
  ctx.stream.quality = row.quality;
  ctx.stream.plan = row.plan as StreamPlan;
  return row.wanted_from;
}

async function afterEnded(
  ctx: RunContext,
  result: RunResult,
  failures: number,
  wanted: number,
  timings: StreamTimings,
): Promise<Step> {
  if (ctx.stream.mode === "live" && (await liveStatus(ctx)) !== "over") {
    return retry(ctx, result, failures, wanted, timings);
  }
  return markEnded(ctx);
}

async function markEnded(ctx: RunContext): Promise<Step> {
  await setState(ctx.deps, ctx.stream.id, { state: "ended", ended_at: new Date() });
  return "done";
}

/** What follows a run. */
async function after(
  ctx: RunContext,
  result: RunResult,
  start: RunStart,
  failures: number,
  timings: StreamTimings,
): Promise<Step> {
  switch (result.end) {
    case "fenced":
    case "lost":
      return "done";
    case "shutdown":
      throw await requeue(ctx);
    case "unwatched":
      return stopOrGoOn(ctx, start.wanted, failures);
    case "jump": {
      const wanted = await wantedNow(ctx);
      return { next: { kind: "jump", from: wanted, offset: 0, wanted }, failures: 0 };
    }
    case "ended":
      return afterEnded(ctx, result, failures, start.wanted, timings);
    case "stalled":
    case "failed":
      if (result.replayed === true) return extractAfresh(ctx, result, start, failures);
      ctx.deps.logger.warn(
        { err: result.error, streamId: ctx.stream.id, end: result.end },
        "a stream's pull broke",
      );
      // A live run often breaks as its broadcast ends: then it is over, not failed.
      if (ctx.stream.mode === "live" && (await liveStatus(ctx)) === "over") return markEnded(ctx);
      return retry(ctx, result, failures, start.wanted, timings);
  }
}

/**
 * A run that loaded the probe's kept answer broke (its URLs refused, most likely): the answer is
 * dropped, and the pull goes on at once, yt-dlp extracting the link afresh; nothing counts as
 * failed.
 */
function extractAfresh(
  ctx: RunContext,
  result: RunResult,
  start: RunStart,
  failures: number,
): Step {
  ctx.deps.logger.info(
    { err: result.error, streamId: ctx.stream.id },
    "a stream's kept answer failed its pull; extracting the link again",
  );
  if (ctx.replay !== undefined) ctx.replay.current = null;
  return { next: result.stored === 0 ? start : goOn(ctx, start.wanted), failures };
}

/** The first run: a jump it was queued for, the stream's start, or going on after a requeue. */
function firstRun(ctx: RunContext, job: PullJob, wanted: number): RunStart {
  if (job.data.from !== undefined) return { kind: "jump", from: job.data.from, offset: 0, wanted };
  if (!ctx.writer.hasPeriods) return { kind: "start", from: wanted, offset: 0, wanted };
  return goOn(ctx, wanted);
}

type Hear = NonNullable<RunContext["hear"]>;

async function pullStream(
  deps: WorkerDeps,
  timings: StreamTimings,
  job: PullJob,
  shutdown: AbortSignal,
  hear: Hear,
) {
  const row = await deps.db
    .selectFrom("streams")
    .select([
      "id",
      "url",
      "mode",
      "quality",
      "started_by",
      "plan",
      "state",
      "wanted_from",
      "extractor",
      "ad_relay_proxies",
    ])
    .where("id", "=", job.data.streamId)
    .executeTakeFirst();
  if (row === undefined || !PULLABLE.has(row.state)) return;
  const stream: PullStream = {
    id: row.id,
    url: row.url,
    mode: row.mode,
    quality: row.quality,
    startedBy: row.started_by,
    plan: row.plan as StreamPlan,
    extractor: row.extractor,
    adRelayProxies: row.ad_relay_proxies,
  };
  const token = randomUUID();
  await sql`
    INSERT INTO stream_live (stream_id, run_id) VALUES (${row.id}, ${token})
    ON CONFLICT (stream_id) DO UPDATE SET run_id = excluded.run_id`.execute(deps.db);
  const writer = new StreamWriter(deps, stream, token, {
    graceMs: timings.evictGraceMs,
    storeRetryMs: timings.storeRetryMs,
    storeRetryFirstMs: timings.storeRetryFirstMs,
    signal: AbortSignal.any([job.signal, shutdown]),
  });
  const ctx: RunContext = {
    deps,
    stream,
    writer,
    timings,
    jobSignal: job.signal,
    shutdown,
    hear,
    replay: { current: job.data.replay ?? null },
  };
  if (!(await streamWatched(deps.db, row.id))) {
    await stopOrGoOn(ctx, row.wanted_from, 0);
    return;
  }
  await setState(deps, row.id, {
    state: sql`CASE WHEN state = 'queued' THEN 'starting' ELSE state END`,
  });
  await writer.begin();
  let step: Step = { next: firstRun(ctx, job, row.wanted_from), failures: 0 };
  while (step !== "done") {
    writer.startRun(step.next.kind, step.next.wanted);
    const result = await runPull(ctx, step.next);
    step = await after(ctx, result, step.next, step.failures, timings);
  }
}

/**
 * The `stream` queue's consumer, the cut that sends every running pull back for shutdown, and
 * `wake`, which has a stream's running pull look now (a jump the api announced) rather than at
 * its next look.
 */
export function streamPullProcessor(
  deps: WorkerDeps,
  timings: StreamTimings = DEFAULT_STREAM_TIMINGS,
) {
  const running = new Set<AbortController>();
  const looks = new Map<string, Set<() => void>>();
  const hear: Hear = (streamId, look) => {
    const set = looks.get(streamId) ?? new Set();
    set.add(look);
    looks.set(streamId, set);
    return () => {
      set.delete(look);
      if (set.size === 0) looks.delete(streamId);
    };
  };
  return {
    abortAll: (): void => {
      for (const cut of running) cut.abort(new ShutdownCut("the replica is shutting down"));
    },
    wake: (streamId: string): void => {
      for (const look of looks.get(streamId) ?? []) look();
    },
    process: async (job: PullJob): Promise<void> => {
      const shutdown = new AbortController();
      running.add(shutdown);
      try {
        await pullStream(deps, timings, job, shutdown.signal, hear);
      } finally {
        running.delete(shutdown);
      }
    },
  };
}
