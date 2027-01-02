import type { PgBus } from "../db/notifications.ts";
import { startJobWorker } from "../jobs/worker.ts";
import type { Consumer, JobWorker } from "../jobs/worker.ts";
import { selfTest } from "../transcode/hwaccel.ts";
import { automationConsumers } from "./automationWorkers.ts";
import type { WorkerDeps } from "./deps.ts";
import { createCancelRegistry, fetchProcessor } from "./fetch.ts";
import { notifyProcessor } from "./notify.ts";
import { probeProcessor } from "./probe.ts";
import { uploadProcessor } from "../uploads/process.ts";
import { exportProcessor } from "./exportRun.ts";
import { endCheckProcessor } from "./fetchLive.ts";
import { refetchCheckProcessor } from "./refetchCheck.ts";
import { refetchEntryProcessor } from "./refetchEntry.ts";
import { picturesProcessor } from "./picturesRun.ts";
import { previewProcessor } from "./previewRun.ts";
import { refetchSkipsProcessor } from "./refetchSkips.ts";
import { SCRATCH_SWEEP_EVERY_MS, sweepScratch } from "./scratch.ts";
import { streamCheckProcessor } from "./streamCheck.ts";
import { streamProbeProcessor } from "./streamProbe.ts";
import { streamPullProcessor } from "./streamPull.ts";
import { subtitlesProcessor } from "./subtitlesJob.ts";
import type {
  EndCheckJob,
  RefetchCheckJob,
  RefetchJob,
  ProbeJob,
  SkipsJob,
  StreamCheckJob,
  StreamProbeJob,
  SubtitlesJob,
} from "../downloads/queues.ts";

/** Pushes sent at once per replica. */
const NOTIFY_CONCURRENCY = 4;
/** Uploads filed at once per replica (docs/uploads.md): each mostly waits on ffprobe. */
const UPLOAD_CONCURRENCY = 2;
/** Copies without sponsors re-encoded at once per transcoding replica: each takes a whole encoder. */
const EXPORT_CONCURRENCY = 1;
/** Hover previews cut at once per transcoding replica (docs/library.md): small, on the CPU. */
const PREVIEW_CONCURRENCY = 1;

export interface DownloadWorkers {
  /** The consumers of every queue (docs/jobs.md). */
  jobs: JobWorker;
  /** Cuts every running fetch, upload, copy and playback run for shutdown; each goes back to its queue. */
  abortRunning(): void;
  /**
   * Puts back, as a shutdown starts, the work that has nothing to finish: streams' pulls, which go
   * back to their queue at once for another replica (or this one restarted) to take on.
   */
  handBack(): void;
  /** Stops listening for cancels and jumps (the job worker is drained by the caller first). */
  close(): Promise<void>;
}

/**
 * Sweeps the scratch folders a dead replica left (docs/downloads.md "Scratch space") now and every
 * 15 minutes, until the returned stop is called. Every replica does: a live run's folder is never
 * stale, whichever replica looks.
 */
function sweepScratchEvery(deps: WorkerDeps): () => void {
  const sweep = () => {
    sweepScratch(deps.workDir, deps.logger).catch((err: unknown) => {
      deps.logger.warn({ err }, "sweeping the scratch space failed");
    });
  };
  sweep();
  const every = setInterval(sweep, SCRATCH_SWEEP_EVERY_MS);
  every.unref();
  return () => {
    clearInterval(every);
  };
}

/**
 * Every consumer of the replica on one job worker (docs/jobs.md), and listeners on the bus: its
 * cancel channel aborts a running fetch when the api asks, its streams channel has a stream's
 * running pull look at a jump at once.
 */
export async function startDownloadWorkers(
  deps: WorkerDeps,
  opts: { concurrency: number; bus: PgBus },
): Promise<DownloadWorkers> {
  const cancels = createCancelRegistry();
  const offCancels = opts.bus.on("uroboros_cancel", (message) => {
    try {
      const { fetchKey, keep } = JSON.parse(message) as { fetchKey?: unknown; keep?: unknown };
      // `keep`: a live recording stopped early, which keeps what it has.
      if (typeof fetchKey === "string" && keep === true) cancels.stop(fetchKey);
      else if (typeof fetchKey === "string") cancels.cancel(fetchKey);
    } catch (err) {
      deps.logger.warn({ err }, "ignoring a malformed cancel message");
    }
  });
  // A replica that runs playback sessions tries its GPU once; a broken one sends runs to the CPU.
  if (deps.transcodeConcurrency > 0) {
    deps.transcoder.gpuWorks = await selfTest({
      hwaccel: deps.transcoder.hwaccel,
      vaapiDevice: deps.transcoder.vaapiDevice,
      ffmpeg: deps.transcoder.ffmpeg.binary,
      ...(deps.transcoder.ffmpeg.env === undefined ? {} : { env: deps.transcoder.ffmpeg.env }),
      logger: deps.logger,
    });
  }
  const automation = automationConsumers(deps);
  const uploads = uploadProcessor(deps);
  const exports = exportProcessor(deps);
  const previews = previewProcessor(deps);
  const pictures = deps.smartSearch == null ? null : picturesProcessor(deps, deps.smartSearch);
  const probes = probeProcessor(deps);
  const skips = refetchSkipsProcessor(deps);
  const subtitles = subtitlesProcessor(deps);
  const streamProbes = streamProbeProcessor(deps);
  const streamChecks = streamCheckProcessor(deps);
  const endChecks = endCheckProcessor(deps);
  const refetchChecks = refetchCheckProcessor(deps);
  const refetches = refetchEntryProcessor(deps);
  const pulls = streamPullProcessor(deps);
  // A jump the api announced: the stream's running pull, if it runs here, looks at once.
  const offStreams = opts.bus.on("uroboros_streams", (message) => {
    try {
      const { jumped } = JSON.parse(message) as { jumped?: unknown };
      if (typeof jumped === "string") pulls.wake(jumped);
    } catch (err) {
      deps.logger.warn({ err }, "ignoring a malformed stream message");
    }
  });
  // One queue, eight kinds of job: a pasted link's probe, a SponsorBlock refetch (`skips`), the
  // subtitles a rate limit held back (`subtitles`), a stream link's probe (`stream`), a link
  // checked before it is watched (`stream-check`), a held recording's broadcast (`end-check`), a
  // subscription's new video asked about again for a better copy (`refetch-check`), or a person's
  // Refetch (`refetch`).
  const probeQueue = (job: {
    name: string;
    data:
      | ProbeJob
      | SkipsJob
      | SubtitlesJob
      | StreamProbeJob
      | StreamCheckJob
      | EndCheckJob
      | RefetchCheckJob
      | RefetchJob;
  }) => {
    if (job.name === "skips") return skips(job as { data: SkipsJob });
    if (job.name === "subtitles") return subtitles(job as { data: SubtitlesJob });
    if (job.name === "stream") return streamProbes(job as { data: StreamProbeJob });
    if (job.name === "stream-check") return streamChecks(job as { data: StreamCheckJob });
    if (job.name === "end-check") return endChecks(job as { data: EndCheckJob });
    if (job.name === "refetch-check") return refetchChecks(job as { data: RefetchCheckJob });
    if (job.name === "refetch") return refetches(job as { data: RefetchJob });
    return probes(job as { data: ProbeJob });
  };
  const consumers: Consumer[] = [
    {
      queue: "probe",
      concurrency: Math.max(4, opts.concurrency),
      process: probeQueue as Consumer["process"],
    },
    {
      queue: "download",
      concurrency: opts.concurrency,
      process: fetchProcessor(deps, cancels) as Consumer["process"],
    },
    {
      queue: "notify",
      concurrency: NOTIFY_CONCURRENCY,
      process: notifyProcessor(deps.push, deps.logger) as Consumer["process"],
    },
    {
      queue: "upload",
      concurrency: UPLOAD_CONCURRENCY,
      process: uploads.process as Consumer["process"],
    },
    ...automation.consumers,
    // Streams' pulls: long and network-bound, so on a queue of their own (docs/streams.md).
    ...(deps.streams.concurrency > 0
      ? [
          {
            queue: "stream" as const,
            concurrency: deps.streams.concurrency,
            process: pulls.process as Consumer["process"],
          },
        ]
      : []),
    // Smart search's stills, a video at a time: the model keeps to a few threads (docs/smart-search.md).
    ...(pictures === null
      ? []
      : [
          {
            queue: "pictures" as const,
            concurrency: 1,
            process: pictures.process as Consumer["process"],
          },
        ]),
    // Copies and previews are made where playback sessions are: replicas with a transcoder to spare.
    ...(deps.transcodeConcurrency > 0
      ? [
          {
            queue: "export" as const,
            concurrency: EXPORT_CONCURRENCY,
            process: exports.process as Consumer["process"],
          },
          {
            queue: "preview" as const,
            concurrency: PREVIEW_CONCURRENCY,
            process: previews.process as Consumer["process"],
          },
        ]
      : []),
  ];
  const jobs = startJobWorker({ db: deps.db, bus: opts.bus, logger: deps.logger, consumers });
  const stopSweeping = sweepScratchEvery(deps);
  return {
    jobs,
    abortRunning() {
      cancels.abortAll();
      uploads.abortAll();
      exports.abortAll();
      previews.abortAll();
      pictures?.abortAll();
      pulls.abortAll();
      automation.abortRunning();
    },
    handBack() {
      pulls.abortAll();
    },
    close() {
      stopSweeping();
      offCancels();
      offStreams();
      return Promise.resolve();
    },
  };
}
