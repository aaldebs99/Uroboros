import { access } from "node:fs/promises";
import { extname, join } from "node:path";
import { download, ffprobe, type DownloadedFile } from "@uroboros/ytdlp";
import { offerForDownloads } from "../downloads/cookieOffers.ts";
import { dispatchFor } from "../downloads/dispatch.ts";
import { RequeueError, UnrecoverableError } from "../jobs/errors.ts";
import { isRateLimit } from "../downloads/rateLimits.ts";
import { StorageError, toDownloadError, type DownloadFailure } from "../downloads/errors.ts";
import { noticeSettled } from "./settledNotices.ts";
import { ytdlpArgsFor } from "../downloads/profiles.ts";
import type { FetchJob } from "../downloads/queues.ts";
import { renditionKey, sidecarKey } from "../storage/index.ts";
import { contentTypeOf } from "../storage/contentType.ts";
import { renditionFacts } from "../transcode/facts.ts";
import { indexKeyframes } from "../transcode/keyframes.ts";
import type { WorkerDeps } from "./deps.ts";
import { upsertMedia } from "./media.ts";
import { lookUpSegments } from "./fetchSegments.ts";
import { createProgressPublisher } from "./progress.ts";
import { openScratch, type Scratch } from "./scratch.ts";
import { holdForSize, sizeGate, TooLarge } from "./sizeHold.ts";
import { LeaseLost, ShutdownAbort, type CancelRegistry } from "./fetchStops.ts";
import { earlyDetails } from "./earlyDetails.ts";
import { ACTIVE, publishAll, waitingUsers } from "./fetchWaiters.ts";
import { afterAnswered, fetchTitle, waitForSite, waitIfLimited } from "./fetchWait.ts";
import {
  finalFailure,
  holdForEnd,
  LIVE_TIMEOUT_MS,
  stoppedRevision,
  supersedeStopped,
} from "./fetchLive.ts";
import { subtitleStep } from "./subtitleStep.ts";
import { storeSubtitles, type FoundSubtitle } from "./subtitles.ts";
import { queuePreview } from "../previews/queue.ts";
import { addVersion } from "../library/versions.ts";
import { accountLimited, backToShared, cookiesForFetch, signInOf } from "./fetchCookies.ts";
import { isOwnRevision, NO_COOKIES } from "../downloads/ownCopy.ts";
import { existingRendition, storedCopy } from "./fetchStored.ts";
import { fingerprintOf } from "./sourceFingerprint.ts";
import { afterSettled, noteReplaced } from "./refetchCheck.ts";
import {
  filedInfo,
  finishedDetails,
  frameThumbnail,
  ownDetails,
  type FiledDetails,
} from "./filedDetails.ts";

const DOWNLOAD_TIMEOUT_MS = 6 * 60 * 60 * 1000;

export { createCancelRegistry, ShutdownAbort, type CancelRegistry } from "./fetchStops.ts";

export interface FetchJobLike {
  id?: string | undefined;
  data: FetchJob;
  attemptsMade: number;
  opts: { attempts?: number | undefined };
  /** Aborts when the run lost its job to another. */
  signal?: AbortSignal;
}

/** How long a fetch cut by shutdown waits before another replica may take it. */
const SHUTDOWN_REQUEUE_DELAY_MS = 1000;

async function dispatchUsers(deps: WorkerDeps, rows: { user_id: string }[]): Promise<void> {
  for (const userId of new Set(rows.map((r) => r.user_id))) await dispatchFor(deps, userId);
}

/**
 * Marks every download waiting on the fetch done, gives each person a library entry and queues the
 * video's hover preview. False (settling nothing) when the rendition is gone: the reaper deleted
 * it, so the fetch runs anew.
 */
export async function settleDone(
  deps: WorkerDeps,
  data: FetchJob,
  rendition: { id: string; media_id: string },
): Promise<boolean> {
  const result = await deps.db.transaction().execute(async (tx) => {
    // Held against the reaper's FOR UPDATE until the entries below are committed.
    const live = await tx
      .selectFrom("renditions")
      .select(["id", "video_codec"])
      .where("id", "=", rendition.id)
      .forKeyShare()
      .executeTakeFirst();
    if (live === undefined) return null;
    const rows = await tx
      .updateTable("downloads")
      .set({
        state: "done",
        rendition_id: rendition.id,
        finished_at: new Date(),
        error_kind: null,
        error_message: null,
        ...NO_COOKIES,
      })
      .where("fetch_key", "=", data.fetchKey)
      .where("state", "in", ACTIVE)
      .returning([
        "id",
        "user_id",
        "subscription_id",
        "version_for_entry_id",
        "upgrade_of_rendition_id",
      ])
      .execute();
    // One active download per person and fetch key, so one entry each, carrying its subscription;
    // a refetch's copy is its entry's new version instead (docs/library.md "Versions"), and an
    // automatic refetch's replaces the copy it was fetched for (`afterSettled`).
    for (const r of rows) {
      if (r.version_for_entry_id !== null) {
        await addVersion(tx, r.version_for_entry_id, rendition.id);
        continue;
      }
      if (r.upgrade_of_rendition_id !== null) continue;
      await supersedeStopped(tx, data, rendition, r.user_id);
      await tx
        .insertInto("library_entries")
        .values({
          user_id: r.user_id,
          media_id: rendition.media_id,
          rendition_id: rendition.id,
          subscription_id: r.subscription_id,
        })
        .onConflict((oc) => oc.columns(["user_id", "rendition_id"]).doNothing())
        .execute();
    }
    const replaced = await afterSettled(deps, tx, data, rendition, rows);
    // The video's hover preview, with the entries (so their people hear of it at commit).
    if (deps.generatePreviews && live.video_codec !== null)
      await queuePreview(deps, rendition.media_id, tx);
    return { rows, replaced };
  });
  if (result === null) return false;
  const settled = result.rows;
  await noteReplaced(deps, rendition, result.replaced);
  await publishAll(deps, settled);
  await dispatchUsers(deps, settled);
  await noticeSettled(
    deps,
    settled.map((r) => r.id),
  );
  return true;
}

async function put(deps: WorkerDeps, key: string, file: string, ext: string): Promise<number> {
  try {
    // Scratch on the library's disk makes this a rename (docs/downloads.md "Scratch space").
    return (await deps.store.move(key, file, contentTypeOf(ext))).size;
  } catch (err) {
    throw new StorageError(err instanceof Error ? err.message : String(err), { cause: err });
  }
}

/**
 * The rendition's key, unless a copy removed within the reaper's grace left that key in the trash:
 * its pending delete would take the new file, so the file goes to the next of `.2`, `.3` and so on
 * before the extension that nothing waits on (deterministic, so a rerun takes the same one).
 */
export async function freeKey(deps: Pick<WorkerDeps, "db">, key: string): Promise<string> {
  const ext = extname(key);
  const stem = key.slice(0, key.length - ext.length);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? key : `${stem}.${String(n)}${ext}`;
    const trashed = await deps.db
      .selectFrom("storage_trash")
      .select("key")
      .where("key", "=", candidate)
      .executeTakeFirst();
    if (trashed === undefined) return candidate;
  }
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

/** What a run stored: the file, the details its media is filed from, and whether it was a recording. */
interface Stored {
  file: DownloadedFile;
  details: FiledDetails;
  recorded: boolean;
}

/**
 * Stores the downloaded file, its sidecars and the subtitles fetched for it (`subtitles`), and
 * records the rendition under `revision`. A video its site gave no thumbnail gets a frame of it.
 */
async function store(
  deps: WorkerDeps,
  data: FetchJob,
  { file, details, recorded }: Stored,
  revision: string,
  subtitles: readonly FoundSubtitle[],
  signal: AbortSignal,
): Promise<{ id: string; media_id: string }> {
  const probed = await ffprobe(file.path, {
    binary: deps.ffprobe.binary,
    ...(deps.ffprobe.env === undefined ? {} : { env: deps.ffprobe.env }),
  });
  const ext = extname(file.path).slice(1).toLowerCase();
  const info = filedInfo(details.info, probed.duration, recorded);
  const mediaId = await upsertMedia(
    deps.db,
    { extractor: data.extractor, videoId: data.videoId },
    info,
  );
  // Before the file moves into the library: a frame is taken from it where it is.
  const thumbnail =
    details.thumbnailPath ??
    (await frameThumbnail(deps, file.path, probed, `${file.path}.frame.jpg`, signal));
  const key = await freeKey(deps, renditionKey(mediaId, data.profileId, revision, ext));
  const size = await put(deps, key, file.path, ext);
  const thumbnailKey = thumbnail === null ? null : sidecarKey(mediaId, "thumbnail", "jpg");
  const thumbnailBytes =
    thumbnail === null || thumbnailKey === null
      ? null
      : await put(deps, thumbnailKey, thumbnail, "jpg");
  const infoKey = (await exists(details.infoJsonPath)) ? sidecarKey(mediaId, "info", "json") : null;
  const infoBytes =
    infoKey === null ? null : await put(deps, infoKey, details.infoJsonPath, "json");
  await upsertMedia(deps.db, { extractor: data.extractor, videoId: data.videoId }, info, {
    thumbnail: { key: thumbnailKey, bytes: thumbnailBytes },
    info: { key: infoKey, bytes: infoBytes },
  });
  await storeSubtitles(deps, mediaId, subtitles);
  // Asked before the rendition's insert, outside any transaction: SponsorBlock can be slow, and the
  // source's server is asked while yt-dlp's links are fresh.
  const sponsor = await lookUpSegments(deps, data, data.args, probed.duration);
  const source = await fingerprintOf(deps, details.info, data.extractor);
  const facts = renditionFacts(probed);
  await deps.db
    .insertInto("renditions")
    .values({
      media_id: mediaId,
      profile_id: data.profileId,
      profile_revision: revision,
      storage_key: key,
      size_bytes: size,
      container: ext,
      ...facts,
      skip_segments: JSON.stringify(sponsor.segments),
      sponsor_highlight: sponsor.highlight,
      sponsor_label: sponsor.label,
      title: info.title,
      source_formats: source === null ? null : JSON.stringify(source),
    })
    .onConflict((oc) => oc.columns(["media_id", "profile_id", "profile_revision"]).doNothing())
    .execute();
  const rendition = await existingRendition(deps, data, revision);
  if (rendition === undefined) throw new StorageError("the rendition was not recorded");
  // Read where the file is now: in the library on the filesystem, still in scratch with S3.
  await indexKeyframes(deps, rendition.id, deps.store.localPath(key) ?? file.path, probed);
  return rendition;
}

/** Records a failure: retryable ones stay running for the queue's next attempt. Returns whether it is final. */
async function recordFailure(
  deps: WorkerDeps,
  job: FetchJobLike,
  failure: DownloadFailure,
): Promise<boolean> {
  const final = finalFailure(job, failure);
  const rows = await deps.db
    .updateTable("downloads")
    .set({
      error_kind: failure.kind,
      error_message: failure.message,
      stderr_tail: failure.stderrTail,
      attempts: job.attemptsMade + 1,
      ...(final ? { state: "failed" as const, finished_at: new Date(), ...NO_COOKIES } : {}),
    })
    .where("fetch_key", "=", job.data.fetchKey)
    .where("state", "in", ACTIVE)
    .returning(["id", "user_id"])
    .execute();
  if (final)
    await offerForDownloads(
      deps.db,
      deps.ytdlp.secretsKey,
      rows.map((r) => r.id),
    );
  await publishAll(deps, rows);
  if (final) {
    await dispatchUsers(deps, rows);
    await noticeSettled(
      deps,
      rows.map((r) => r.id),
    );
  }
  return final;
}

async function markRunning(deps: WorkerDeps, job: FetchJobLike): Promise<void> {
  const rows = await deps.db
    .updateTable("downloads")
    .set({
      state: "running",
      started_at: new Date(),
      attempts: job.attemptsMade + 1,
      retry_at: null,
    })
    .where("fetch_key", "=", job.data.fetchKey)
    .where("state", "in", ACTIVE)
    .returning(["id", "user_id"])
    .execute();
  await publishAll(deps, rows);
}

/**
 * One run of a fetch: what stops its live recording early, whether yt-dlp said its pick is live, and
 * the cookies its person said yes to (docs/downloads.md "Cookies").
 */
interface Run {
  stop: AbortSignal | undefined;
  live: boolean;
  cookies: string | null;
}

/** Runs yt-dlp into `scratch`, stores the file and settles everyone waiting on the fetch. */
async function downloadAndSettle(
  deps: WorkerDeps,
  data: FetchJob,
  scratch: string,
  controller: AbortController,
  run: Run,
): Promise<void> {
  const { signal } = controller;
  // Before a byte is fetched: too large, and nobody waiting said yes, stops the run (sizeHold.ts).
  const onSize = await sizeGate(deps, data.fetchKey, controller);
  const progress = createProgressPublisher(deps.db, data.fetchKey);
  const early = earlyDetails(deps, data, scratch);
  const { format, extraArgs: profileArgs } = ytdlpArgsFor(data.args);
  const signIn = await signInOf(deps, data, run.cookies);
  const result = await download(data.url, {
    binary: deps.ytdlp.binary,
    ...(deps.ytdlp.env === undefined ? {} : { env: deps.ytdlp.env }),
    ...signIn,
    ...(deps.ytdlp.jsRuntime === undefined ? {} : { jsRuntime: deps.ytdlp.jsRuntime }),
    workDir: scratch,
    format,
    // The profile's alone: subtitles are fetched apart, once the media is in (subtitleStep.ts).
    extraArgs: profileArgs,
    signal,
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
    liveTimeoutMs: LIVE_TIMEOUT_MS,
    ...(run.stop === undefined ? {} : { stop: run.stop }),
    onProgress: (event) => {
      early.progress(event);
      progress(event);
    },
    onSize: (size) => {
      if (size.live) run.live = true;
      onSize(size);
    },
  }).finally(early.settled);
  // Held for its size even when yt-dlp got to the end before the stop reached it.
  if (signal.reason instanceof TooLarge) throw signal.reason;
  const file = result.files[0];
  if (file === undefined) throw new StorageError("yt-dlp finished without a file");
  progress({ phase: "storing" });
  // A recording's details are the broadcast's as it began: asked again now it's over.
  const own = await ownDetails(file);
  const details = run.live
    ? await finishedDetails(deps, data.url, own, join(scratch, "details"), { signIn, signal })
    : own;
  // Before the store moves the .info.json away: the tracks are picked and fetched from it.
  const title = await fetchTitle(deps, data.fetchKey);
  const picked = { ...file, info: details.info, infoJsonPath: details.infoJsonPath };
  const subtitles = await subtitleStep(deps, data, picked, join(scratch, "subs"), {
    signIn,
    signal,
    title,
  });
  // A recording stopped early is a part of its broadcast, kept apart from its VOD (fetchLive.ts).
  const revision = result.stoppedEarly ? stoppedRevision(data.revision) : data.revision;
  const stored = { file, details, recorded: run.live };
  const rendition = await store(deps, data, stored, revision, subtitles.found, signal);
  if (!(await settleDone(deps, data, rendition))) {
    throw new StorageError("the rendition was not recorded");
  }
  await afterAnswered(deps, data, rendition, subtitles, run.cookies !== null);
}

/**
 * A run that failed: a rate limit is waited out, never spent as an attempt; a live recording's
 * last failure waits for the broadcast to end, then fetches its VOD; any other is recorded. Throws
 * unless the fetch is held.
 */
async function settleFailure(
  deps: WorkerDeps,
  job: FetchJobLike,
  run: Run,
  err: unknown,
): Promise<void> {
  if (run.cookies !== null && isRateLimit(err)) return accountLimited(deps, job.data, err);
  await waitIfLimited(deps, job, err);
  const failure = toDownloadError(err);
  deps.logger.warn({ err, fetchKey: job.data.fetchKey, kind: failure.kind }, "fetch failed");
  // Never with cookies: waiting for a broadcast to end asks its site again and again.
  if (run.live && run.cookies === null && (await holdForEnd(deps, job, failure))) return;
  if (await recordFailure(deps, job, failure)) throw new UnrecoverableError(failure.message);
  throw err instanceof Error ? err : new Error(String(err));
}

/** Downloads one video in one profile revision and settles everyone waiting on it. */
export function fetchProcessor(deps: WorkerDeps, cancels: CancelRegistry) {
  return async (job: FetchJobLike): Promise<void> => {
    const data = job.data;
    if ((await waitingUsers(deps, data.fetchKey)).length === 0) return;
    const stored = await storedCopy(deps, data);
    if (stored !== undefined && (await settleDone(deps, data, stored))) return;
    const cookies = await cookiesForFetch(deps, data);
    // A site that is rate-limiting this server is not asked: the fetch waits, queued. One with its
    // person's cookies asks as them.
    if (cookies === null) {
      if (isOwnRevision(data.revision)) return backToShared(deps, data);
      await waitForSite(deps, job);
    }
    const controller = cancels.start(data.fetchKey);
    job.signal?.addEventListener(
      "abort",
      () => {
        controller.abort(new LeaseLost());
      },
      { once: true },
    );
    let scratch: Scratch | undefined;
    const run: Run = { stop: cancels.stopSignal(data.fetchKey), live: false, cookies };
    try {
      await markRunning(deps, job);
      // A folder of this run's own: a run that lost the job may still be writing in its folder.
      scratch = await openScratch(deps.workDir, encodeURIComponent(data.fetchKey));
      await downloadAndSettle(deps, data, scratch.dir, controller, run);
    } catch (err) {
      if (controller.signal.reason instanceof ShutdownAbort) {
        // Back to the queue as it was: no failure, no cancel, and no attempt spent.
        deps.logger.info({ fetchKey: data.fetchKey }, "fetch cut by shutdown; requeued");
        throw new RequeueError(SHUTDOWN_REQUEUE_DELAY_MS, { cause: err });
      }
      if (controller.signal.reason instanceof TooLarge) {
        // Not a failure: everyone waiting is held for their OK, and no attempt is spent.
        await holdForSize(deps, data, controller.signal.reason.bytes);
        return;
      }
      if (controller.signal.reason instanceof LeaseLost) {
        // Another run has the job now: it records how the fetch ends.
        deps.logger.warn({ fetchKey: data.fetchKey }, "fetch lost its job to another run; stopped");
        return;
      }
      if (controller.signal.aborted) {
        // Someone may have started waiting while the cancel was on its way; their dispatch found
        // this job still live and added nothing, so the fetch must run again for them.
        if ((await waitingUsers(deps, data.fetchKey)).length === 0) return;
        throw new Error("cancelled while someone still waits; retrying", { cause: err });
      }
      await settleFailure(deps, job, run, err);
    } finally {
      cancels.end(data.fetchKey);
      await scratch?.dispose();
    }
  };
}
