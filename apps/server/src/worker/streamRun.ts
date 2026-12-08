import { pull, type PullPlan, type StreamReplay } from "@uroboros/ytdlp";
import type { StreamQuality } from "@uroboros/contract";
import type { StreamMode } from "../db/streamsSchema.ts";
import { type GrowingSegment, GrowingSegmenter } from "../streams/growingSegmenter.ts";
import { LiveTimeline } from "../streams/liveTimeline.ts";
import { PART_TARGET } from "../streams/playlist.ts";
import { type StreamPlan, videoCodecOf } from "../streams/plan.ts";
import { type TrueKeyframes, trueKeyframes } from "../streams/trueKeyframes.ts";
import { streamWatched } from "../streams/views.ts";
import { TWITCH_LIVE_EXTRACTOR } from "../twitchAds/applies.ts";
import { type RelayRun, startRelayForRun } from "../twitchAds/run.ts";
import {
  Fmp4Reader,
  type Fragment,
  type Init,
  presentationTime,
  steadyInit,
} from "../transcode/fmp4.ts";
import type { WorkerDeps } from "./deps.ts";
import { withLoginsOf } from "./logins.ts";
import { ytdlpOptions } from "./probe.ts";
import { FencedError } from "./sessionWriter.ts";
import type { RunKind, StreamWriter } from "./streamWriter.ts";

/** One run of a stream's pull (docs/streams.md): yt-dlp into ffmpeg, its parts stored as cut. */

/** Why a run ended other than by failing. */
export type RunEnd = "ended" | "unwatched" | "jump" | "stalled" | "fenced" | "shutdown" | "lost";

export interface RunResult {
  end: RunEnd | "failed";
  error?: unknown;
  /** Parts this run stored. */
  stored: number;
  /** Whether it loaded the probe's kept answer rather than extracting the link. */
  replayed?: boolean;
}

export interface RunStart {
  kind: RunKind;
  /** A video on demand: where to start (a jump's spot, or where a resume goes on from). */
  from: number;
  /** A live restart: where on the timeline its parts go on. */
  offset: number;
  /** A video on demand's wanted start when the run began: another means a jump. */
  wanted: number;
}

export interface PullStream {
  id: string;
  url: string;
  mode: StreamMode;
  quality: StreamQuality;
  startedBy: string | null;
  plan: StreamPlan;
  /** yt-dlp's extractor: an ad-free pull is a Twitch live stream's (docs/streams.md "Twitch ads"). */
  extractor: string;
  /** An ad-free pull's proxy servers; null for every other pull. */
  adRelayProxies: string[] | null;
}

export interface RunContext {
  deps: WorkerDeps;
  stream: PullStream;
  writer: StreamWriter;
  timings: { checkMs: number; watchdogMs: number; target: number; rampFrom: number };
  /** The job's lease (lost: another run has it) and the replica's shutdown. */
  jobSignal: AbortSignal;
  shutdown: AbortSignal;
  /**
   * Where a run hears it should look now (a jump, told on the bus), besides its periodic look;
   * returns how to stop hearing.
   */
  hear?: (streamId: string, look: () => void) => () => void;
  /** The probe's answer while it is kept (docs/streams.md "How fast it starts"). */
  replay?: { current: StreamReplay | null };
}

/**
 * The kept answer a run loads: while it lasts, for a video on demand's every run (its jumps
 * included) and a live stream's first; a live restart asks yt-dlp afresh.
 */
function replayFor(ctx: RunContext, start: RunStart): StreamReplay | null {
  const kept = ctx.replay?.current ?? null;
  if (kept === null || Date.now() >= kept.until) return null;
  return ctx.stream.mode === "on_demand" || start.kind === "start" ? kept : null;
}

/**
 * The relay an ad-free Twitch live pull's run reads (docs/streams.md "Twitch ads"), started before
 * yt-dlp; null for every other pull.
 */
function relayFor(
  ctx: RunContext,
  options: Omit<ReturnType<typeof ytdlpOptions>, "timeoutMs">,
  signal: AbortSignal,
): Promise<RelayRun> | null {
  const proxies = ctx.stream.adRelayProxies;
  const { mode, extractor } = ctx.stream;
  if (proxies === null || mode !== "live" || extractor !== TWITCH_LIVE_EXTRACTOR) return null;
  const { flat: _flat, ...ytdlp } = options;
  return startRelayForRun({
    url: ctx.stream.url,
    quality: ctx.stream.quality,
    proxies,
    ytdlp,
    signal,
    log: ctx.deps.logger.child({ streamId: ctx.stream.id }),
  });
}

class Stop extends Error {
  constructor(readonly end: RunEnd) {
    super(end);
  }
}

/** A fragment this close before a resume's start still counts as at it. */
const EPSILON = 0.001;
/** A live source's timestamps jumping further than this from where they were are taken out. */
const MAX_JUMP_SECONDS = 10;

/** The track a stream's parts are cut on: its video, or its audio when it has none. */
function referenceTrack(init: Init, plan: StreamPlan): number {
  const kind = plan.hasVideo ? "vide" : "soun";
  const found = [...init.tracks].find(([, t]) => t.kind === kind);
  return found?.[0] ?? [...init.tracks.keys()][0] ?? 1;
}

/**
 * How long a run takes to its first bytes and its first part stored (docs/streams.md "How fast it
 * starts"), logged once each: what a person waits through when a stream starts or jumps.
 */
function runClock(ctx: RunContext, start: RunStart) {
  const began = Date.now();
  const fields = { streamId: ctx.stream.id, kind: start.kind, from: start.from };
  let bytes = false;
  let part = false;
  ctx.deps.logger.info(fields, "a stream's run began");
  return {
    bytes: () => {
      if (bytes) return;
      bytes = true;
      ctx.deps.logger.info(
        { ...fields, ms: Date.now() - began },
        "a stream's run sent its first bytes",
      );
    },
    part: () => {
      if (part) return;
      part = true;
      ctx.deps.logger.info(
        { ...fields, ms: Date.now() - began },
        "a stream's run stored its first part",
      );
    },
  };
}

/** What a run cuts its fMP4 with, from its init. */
interface Cutting {
  init: Init;
  /** The H.264 video's keyframes, made ones a browser can start decoding at; null otherwise. */
  keyframes: TrueKeyframes | null;
  /** A live stream's, mending its timeline; null on demand. */
  timeline: LiveTimeline | null;
  segmenter: GrowingSegmenter;
}

function cuttingFor(ctx: RunContext, start: RunStart, box: Init): Cutting {
  const trackId = referenceTrack(box, ctx.stream.plan);
  return {
    // Its stated bitrates differ on every run: without them, a restart's init is the stored one.
    init: { ...box, bytes: steadyInit(box.bytes) },
    keyframes: ctx.stream.plan.hasVideo ? trueKeyframes(box, trackId) : null,
    timeline:
      ctx.stream.mode === "live"
        ? new LiveTimeline({
            trackId,
            maxJump: MAX_JUMP_SECONDS,
            ...(start.kind === "restart" ? { carryOn: start.offset } : {}),
          })
        : null,
    // A live stream's first parts come from the segments it starts behind its edge; a video on
    // demand's from a pull that only just began, so they start short. A live stream's pieces are
    // its low-latency playlist's, which end a part where one is short (docs/streams.md).
    segmenter: new GrowingSegmenter({
      trackId,
      target: ctx.timings.target,
      ...(ctx.stream.mode === "on_demand"
        ? { rampFrom: ctx.timings.rampFrom }
        : { pieceTarget: PART_TARGET }),
    }),
  };
}

/** For the watchdog: when the run stores what came, and when it waits on its source again. */
interface Reading {
  storing: () => void;
  waiting: () => void;
}

/** Cuts the run's fMP4 into parts and stores each; a resume skips what was stored already. */
function consumer(ctx: RunContext, start: RunStart, stopped: () => boolean, reading: Reading) {
  const clock = runClock(ctx, start);
  let stored = 0;
  const consume = async (fmp4: AsyncIterable<Buffer>) => {
    const reader = new Fmp4Reader();
    let cut: Cutting | null = null;
    let skipping = start.kind === "resume";
    const store = async (c: Cutting, seg: GrowingSegment) => {
      await ctx.writer.part(c.init.bytes, seg);
      stored++;
      clock.part();
    };
    const keepOne = async (c: Cutting, f: Fragment) => {
      const t = presentationTime(f, referenceTrack(c.init, ctx.stream.plan));
      if (skipping && (t === null || t + EPSILON < start.from)) return;
      skipping = false;
      for (const seg of c.segmenter.push(f)) await store(c, seg);
      // A live part's fragments are listed as they come (low latency), after the part they end.
      const piece = c.segmenter.lastPiece;
      if (piece !== null) await ctx.writer.piece(c.init.bytes, piece);
    };
    const keep = async (c: Cutting, raw: Fragment) => {
      const f = c.keyframes === null ? raw : c.keyframes.fix(raw);
      for (const g of c.timeline === null ? [f] : c.timeline.fix(f)) await keepOne(c, g);
    };
    for await (const chunk of fmp4) {
      reading.storing();
      clock.bytes();
      for (const box of reader.push(chunk)) {
        if (box.kind === "init") cut = cuttingFor(ctx, start, box);
        else if (cut !== null) await keep(cut, box);
      }
      reading.waiting();
    }
    const last = stopped() || cut === null ? null : cut.segmenter.end();
    if (last !== null && cut !== null) {
      reading.storing();
      await store(cut, last);
      reading.waiting();
    }
  };
  return { consume, stored: () => stored };
}

function planOf(stream: PullStream, start: RunStart): PullPlan {
  return {
    quality: stream.quality,
    live: stream.mode === "live",
    from: stream.mode === "live" ? 0 : start.from,
    offset: stream.mode === "live" ? start.offset : 0,
    copyAudio: stream.plan.copyAudio,
    // A live stream is H.264 (its probe asks again for it); a video on demand pulls the codec its
    // probe picked, as the plan names it.
    videoCodec: stream.mode === "live" ? "h264" : (videoCodecOf(stream.plan.codecs) ?? "h264"),
  };
}

/**
 * Runs the pull once, until the source ends, nobody watches, a jump moves it, it stalls (nothing
 * for the watchdog's while), another pull takes the stream, the job is lost, or the replica stops.
 */
export async function runPull(ctx: RunContext, start: RunStart): Promise<RunResult> {
  const controller = new AbortController();
  const stop = (end: RunEnd) => {
    if (!controller.signal.aborted) controller.abort(new Stop(end));
  };
  const onLost = () => {
    stop("lost");
  };
  const onShutdown = () => {
    stop("shutdown");
  };
  ctx.jobSignal.addEventListener("abort", onLost, { once: true });
  ctx.shutdown.addEventListener("abort", onShutdown, { once: true });
  // Since when the run has waited on its source; null while it stores what came, which is no
  // silence of the source's, however long it takes.
  let waitingSince: number | null = Date.now();
  const look = () => {
    void check(ctx, start, waitingSince, stop);
  };
  const watch = setInterval(look, ctx.timings.checkMs);
  const deaf = ctx.hear?.(ctx.stream.id, look);
  const run = consumer(ctx, start, () => controller.signal.aborted, {
    storing: () => {
      waitingSince = null;
    },
    waiting: () => {
      waitingSince = Date.now();
    },
  });
  const reason = () => (controller.signal.reason as Stop).end;
  // An ad-free pull's runs load their relay's answer, never the probe's.
  const replay = ctx.stream.adRelayProxies === null ? replayFor(ctx, start) : null;
  const replayed = replay !== null;
  let relay: RelayRun | null = null;
  try {
    const { timeoutMs: _timeout, ...options } = ytdlpOptions(
      ctx.stream.startedBy === null ? ctx.deps : await withLoginsOf(ctx.deps, ctx.stream.startedBy),
    );
    relay = await relayFor(ctx, options, controller.signal);
    const info = relay?.info ?? replay?.info;
    await pull(
      ctx.stream.url,
      planOf(ctx.stream, start),
      {
        ...options,
        ffmpeg: ctx.deps.ffmpeg,
        signal: controller.signal,
        ...(info === undefined ? {} : { replay: info }),
      },
      run.consume,
    );
    return { end: controller.signal.aborted ? reason() : "ended", stored: run.stored(), replayed };
  } catch (err) {
    if (err instanceof FencedError) return { end: "fenced", stored: run.stored(), replayed };
    if (controller.signal.aborted) return { end: reason(), stored: run.stored(), replayed };
    return { end: "failed", error: err, stored: run.stored(), replayed };
  } finally {
    relay?.stop();
    clearInterval(watch);
    deaf?.();
    ctx.jobSignal.removeEventListener("abort", onLost);
    ctx.shutdown.removeEventListener("abort", onShutdown);
  }
}

/**
 * The run's periodic look: is it still watched, still sending (silent no longer than the watchdog's
 * while, `waitingSince` null while it stores what came), not jumped? A video on demand's switch is
 * a jump too, whose quality moves even where its spot doesn't (docs/streams.md "Switching
 * quality").
 */
async function check(
  ctx: RunContext,
  start: RunStart,
  waitingSince: number | null,
  stop: (end: RunEnd) => void,
) {
  if (waitingSince !== null && Date.now() - waitingSince > ctx.timings.watchdogMs) stop("stalled");
  try {
    if (!(await streamWatched(ctx.deps.db, ctx.stream.id))) stop("unwatched");
    if (ctx.stream.mode !== "on_demand") return;
    const row = await ctx.deps.db
      .selectFrom("streams")
      .select(["wanted_from", "quality"])
      .where("id", "=", ctx.stream.id)
      .executeTakeFirst();
    if (row === undefined) return;
    if (row.wanted_from !== start.wanted || row.quality !== ctx.stream.quality) stop("jump");
  } catch (err) {
    ctx.deps.logger.warn({ err, streamId: ctx.stream.id }, "could not check on a stream's pull");
  }
}
