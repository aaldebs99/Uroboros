import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { gridPixelsArgs } from "@uroboros/ytdlp";
import type { PicturesJob } from "../downloads/queues.ts";
import { RequeueError } from "../jobs/errors.ts";
import type { Job, Processor } from "../jobs/queues.ts";
import { GRID, scrubSheetKey } from "../previews/scrub.ts";
import { aborted } from "../shared/deadline.ts";
import { fetchModel } from "../smartSearch/modelFiles.ts";
import type { SmartSearch } from "../smartSearch/service.ts";
import { markRead, storeVectors, type StillVector } from "../smartSearch/vectors.ts";
import type { WorkerDeps } from "./deps.ts";
import { runFfmpeg } from "./ffmpegRun.ts";
import { openScratch, type Scratch } from "./scratch.ts";

/**
 * The `pictures` job (docs/smart-search.md "Reading stills"): a video's stills, read from its scrub
 * previews' grids by the model and kept as vectors; or, for no video, the model itself, fetched into
 * storage for every replica.
 */

/** A cut for shutdown goes back to the queue this soon, on any replica. */
const SHUTDOWN_REQUEUE_DELAY_MS = 1000;
const PER_GRID = GRID * GRID;

class ShutdownCut extends Error {}
const CUT = Symbol("cut");

export interface PicturesProcessor {
  process: Processor<PicturesJob>;
  /** Cuts what runs for shutdown; each goes back to its queue. */
  abortAll(): void;
}

export function picturesProcessor(deps: WorkerDeps, smart: SmartSearch): PicturesProcessor {
  const running = new Set<AbortController>();
  return {
    abortAll() {
      for (const cut of running) cut.abort(new ShutdownCut("the replica is shutting down"));
    },
    async process(job) {
      const cut = new AbortController();
      running.add(cut);
      const signal = AbortSignal.any([job.signal, cut.signal]);
      let scratch: Scratch | undefined;
      try {
        scratch = await openScratch(deps.workDir, `pictures-${job.data.mediaId ?? "model"}`);
        if (job.data.mediaId === null)
          await fetchModel({ store: deps.store, model: smart.model, dir: scratch.dir, signal });
        else await readStills(deps, smart, job.data.mediaId, scratch.dir, signal);
      } catch (err) {
        if (cut.signal.aborted) throw new RequeueError(SHUTDOWN_REQUEUE_DELAY_MS, { cause: err });
        await giveUp(deps, smart, job, err);
        throw err;
      } finally {
        running.delete(cut);
        await scratch?.dispose();
      }
    },
  };
}

/** On its last attempt a video is marked, so it isn't queued again until tomorrow (`sweepPictures`). */
async function giveUp(
  deps: WorkerDeps,
  smart: SmartSearch,
  job: Job<PicturesJob>,
  err: unknown,
): Promise<void> {
  const { mediaId } = job.data;
  if (mediaId === null || job.signal.aborted || job.attemptsMade + 1 < job.opts.attempts) return;
  const media = await deps.db
    .selectFrom("media")
    .select("id")
    .where("id", "=", mediaId)
    .executeTakeFirst();
  if (media === undefined) return;
  await markRead(deps.db, mediaId, smart.model.id, { stills: 0, failed: true });
  deps.logger.warn({ err, mediaId }, "a video's stills could not be read for smart search");
}

/** `work`, or the reason as soon as `signal` cuts it: the model answers a grid in its own time. */
async function unlessCut<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const answered = new AbortController();
  try {
    const first = await Promise.race([work, aborted(signal, answered.signal).then(() => CUT)]);
    if (first !== CUT) return first as T;
    throw signal.reason;
  } finally {
    answered.abort();
  }
}

async function readStills(
  deps: WorkerDeps,
  smart: SmartSearch,
  mediaId: string,
  dir: string,
  signal: AbortSignal,
): Promise<void> {
  const scrub = await deps.db
    .selectFrom("scrub_previews")
    .select(["every_seconds", "frames", "width", "height", "sheets"])
    .where("media_id", "=", mediaId)
    .executeTakeFirst();
  // Gone since it was queued, or its previews being made again: a later pass finds it.
  if (scrub === undefined) return;
  const shape = { width: scrub.width, height: scrub.height, columns: GRID };
  const [jpeg, pixels] = [join(dir, "grid.jpg"), join(dir, "grid.rgb")];
  const stills: StillVector[] = [];
  for (let sheet = 0; sheet < scrub.sheets; sheet++) {
    signal.throwIfAborted();
    const { body } = await deps.store.open(scrubSheetKey(mediaId, sheet));
    await pipeline(Readable.fromWeb(body), createWriteStream(jpeg), { signal });
    await runFfmpeg(deps, gridPixelsArgs({ input: jpeg, output: pixels }), signal);
    const first = sheet * PER_GRID;
    const count = Math.min(PER_GRID, scrub.frames - first);
    const which = Array.from({ length: count }, (_, i) => i);
    const vectors = await unlessCut(smart.embedder.pictures(pixels, shape, which), signal);
    for (const [i, vector] of vectors.entries())
      stills.push({ still: first + i, atS: (first + i) * scrub.every_seconds, vector });
  }
  await rm(pixels, { force: true });
  await storeVectors(deps.db, mediaId, smart.model.id, stills);
}
