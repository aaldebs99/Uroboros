import type { SubtitleChoice, YtDlpError } from "@uroboros/ytdlp";
import type { SubtitlesJob } from "../downloads/queues.ts";
import {
  activeCooldown,
  clearRateLimit,
  noteRateLimit,
  requeueDelay,
  siteOf,
} from "../downloads/rateLimits.ts";
import { mediaTitle } from "../downloads/rateLimitLog.ts";
import { RequeueError } from "../jobs/errors.ts";
import type { WorkerDeps } from "./deps.ts";
import { withLoginsOf } from "./logins.ts";
import { openScratch } from "./scratch.ts";
import { DEFAULT_SUBTITLE_CHOICE, fetchPicked, limitScope, storedLangs } from "./subtitleStep.ts";
import { storeSubtitles } from "./subtitles.ts";

/**
 * One subtitles job per media and choice: a second ask for the same languages while one waits adds
 * none, while another profile's languages wait in a job of their own.
 */
export function subtitlesJobKey(mediaId: string, choice: SubtitleChoice): string {
  const languages = [...choice.languages].sort().join(",");
  return `subtitles:${mediaId}:${languages}:${choice.automatic ? "auto" : "own"}`;
}

/** Failures other than a rate limit: tried this many times, this far apart. */
const ATTEMPTS = 2;
const RETRY_AFTER_MS = 5 * 60_000;

/** Queues the subtitles a rate limit held back, for just after their cooldown ends at `until`. */
export async function queueHeldSubtitles(
  deps: Pick<WorkerDeps, "queues">,
  data: SubtitlesJob,
  until: Date,
): Promise<void> {
  await deps.queues.probe.add("subtitles", data, {
    key: subtitlesJobKey(data.mediaId, data.subtitles ?? DEFAULT_SUBTITLE_CHOICE),
    delayMs: requeueDelay(until),
    attempts: ATTEMPTS,
    backoff: { type: "fixed", delayMs: RETRY_AFTER_MS },
  });
}

/** Until when the site, or its subtitles, are not to be asked; null when they may be now. */
async function cooling(deps: WorkerDeps, site: string): Promise<Date | null> {
  return (
    (await activeCooldown(deps.db, site, "site")) ??
    (await activeCooldown(deps.db, site, "subtitles"))
  );
}

/**
 * A rate limit waits out its cooldown, the subtitles' or (the video's page refused) the site's,
 * however long it takes (throws `RequeueError`); any other failure is the job's, tried again.
 */
async function waitOrFail(deps: WorkerDeps, data: SubtitlesJob, err: YtDlpError): Promise<never> {
  if (err.kind !== "rate_limited") {
    deps.logger.warn({ err, mediaId: data.mediaId }, "fetching held-back subtitles failed");
    throw err;
  }
  const next = await noteRateLimit(deps.db, siteOf(data.url), limitScope(err), err.retryAfterMs, {
    source: "subtitles",
    message: err.message,
    url: data.url,
    title: await mediaTitle(deps.db, data.mediaId),
    mediaId: data.mediaId,
  });
  throw new RequeueError(requeueDelay(next), { cause: err });
}

/**
 * The probe queue's `subtitles` jobs (docs/downloads.md "Rate limits"): fetches the subtitles a
 * site's rate limit kept from a video's fetch, once the cooldown is over: the video's details
 * anew, then the tracks of the fetch's choice it still lacks, picked from them (`fetchPicked`),
 * stored beside the file as the fetch would have (searchable too). While the site still limits
 * them the job waits again, as long as it takes; a video gone meanwhile drops them.
 */
export function subtitlesProcessor(deps: WorkerDeps) {
  return async (job: { data: SubtitlesJob }): Promise<void> => {
    const { mediaId, renditionId, url, userId } = job.data;
    const rendition = await deps.db
      .selectFrom("renditions")
      .select("storage_key")
      .where("id", "=", renditionId)
      .where("media_id", "=", mediaId)
      .executeTakeFirst();
    if (rendition === undefined) return;
    const site = siteOf(url);
    const until = await cooling(deps, site);
    if (until !== null) throw new RequeueError(requeueDelay(until));
    // A folder of this run's own: a run that lost the job may still be writing in its folder.
    const scratch = await openScratch(deps.workDir, `subtitles-${mediaId}`);
    try {
      const got = await fetchPicked(deps, {
        url,
        info: null,
        infoJsonPath: null,
        choice: job.data.subtitles ?? DEFAULT_SUBTITLE_CHOICE,
        have: await storedLangs(deps.db, { mediaId }),
        dir: scratch.dir,
        signIn: { logins: (await withLoginsOf(deps, userId)).ytdlp.logins ?? [] },
        pacing: job.data.pacing ?? [],
      });
      await storeSubtitles(deps, mediaId, got.found);
      if (got.failure !== null) await waitOrFail(deps, job.data, got.failure);
      // Asked and answered: the site's subtitle limits in a row are over.
      if (got.picks.length > 0) await clearRateLimit(deps.db, site, "subtitles");
    } finally {
      await scratch.dispose();
    }
  };
}
