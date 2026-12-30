import type { VideoInfo } from "@uroboros/ytdlp";
import type { Transaction } from "kysely";
import type { Database } from "../db/schema.ts";
import { dispatchFor, queueDownload } from "../downloads/dispatch.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import { getProfile } from "../downloads/profiles.ts";
import type { FetchJob, RefetchCheckJob } from "../downloads/queues.ts";
import { failureText, noteTaskEvent, type TaskRun } from "../health/taskEvents.ts";
import { RequeueError } from "../jobs/errors.ts";
import { compareSource, storedFingerprint } from "../library/fingerprint.ts";
import { replaceRendition, versionRevision } from "../library/versions.ts";
import type { WorkerDeps } from "./deps.ts";
import { probeAsProfile } from "./refetchEntry.ts";
import { fingerprintOf } from "./sourceFingerprint.ts";

/**
 * A better copy when YouTube finishes processing (docs/automation.md): YouTube publishes a new
 * upload at low resolutions while it processes the higher ones, and says nothing when they are done
 * (its push fires only for uploads and edits). So a subscription's new video is asked about again
 * at each of `UROBOROS_AUTO_REFETCH_HOURS` after its download; when its format profile would now
 * pick a higher resolution than the stored copy's, or another file at the same one (its source
 * fingerprint differs: a re-encode), the better copy is fetched for the subscription's owner, and it
 * replaces the stored one for everyone who plays it. Each check and each replacement
 * is logged in Admin › Health's Events.
 */

const HOUR = 3_600_000;
/** A video published longer ago than this is processed already: nothing to wait for. */
const NEW_FOR_DAYS = 2;
const ACTIVE = ["queued", "running"] as const;

export const refetchCheckKey = (mediaId: string, profileId: string) =>
  `refetch-check|${mediaId}|${profileId}`;

/** A settled download, as the fetch's settle hands it over. */
interface Settled {
  user_id: string;
  subscription_id: string | null;
  version_for_entry_id: string | null;
  upgrade_of_rendition_id: string | null;
}

/** Whether `uploadDate` (YYYYMMDD) is within the last two days; unknown counts as new. */
function isNew(uploadDate: string | null, now = Date.now()): boolean {
  if (uploadDate === null) return true;
  const day = Date.UTC(
    Number(uploadDate.slice(0, 4)),
    Number(uploadDate.slice(4, 6)) - 1,
    Number(uploadDate.slice(6, 8)),
  );
  return Number.isNaN(day) || now - day <= (NEW_FOR_DAYS + 1) * 24 * HOUR;
}

/**
 * Whether the copy that landed is lower than the one it was fetched to replace: its download asked
 * the site anew (perhaps much later, after a cooldown or a retry), so it may have got less than the
 * check saw.
 */
async function landedLower(
  tx: Transaction<Database>,
  old: string,
  landed: string,
): Promise<boolean> {
  const rows = await tx
    .selectFrom("renditions")
    .select(["id", "height"])
    .where("id", "in", [old, landed])
    .execute();
  const height = (id: string) => rows.find((r) => r.id === id)?.height ?? null;
  const before = height(old);
  const after = height(landed);
  return before !== null && after !== null && after < before;
}

/**
 * As a fetch settles, in its transaction: each subscription's download of a new YouTube video
 * schedules its checks, and an automatic refetch's better copy replaces the one it was fetched for
 * (never by a lower one: that is left to the reaper). Answers the replacements, to log once
 * committed.
 */
export async function afterSettled(
  deps: WorkerDeps,
  tx: Transaction<Database>,
  data: FetchJob,
  rendition: { id: string; media_id: string },
  rows: readonly Settled[],
): Promise<
  { old: string; userId: string; subscriptionId: string | null; moved: number; kept: boolean }[]
> {
  const replaced = [];
  for (const r of rows) {
    const old = r.upgrade_of_rendition_id;
    if (old === null) continue;
    const kept = await landedLower(tx, old, rendition.id);
    const moved = kept ? 0 : await replaceRendition(tx, old, rendition.id);
    replaced.push({ old, userId: r.user_id, subscriptionId: r.subscription_id, moved, kept });
  }
  const hours = deps.autoRefetchHours ?? [];
  const first = hours[0];
  const fromSubscription = rows.find(
    (r) =>
      r.subscription_id !== null &&
      r.version_for_entry_id === null &&
      r.upgrade_of_rendition_id === null,
  );
  if (first === undefined || fromSubscription?.subscription_id == null) return replaced;
  if (data.extractor !== "youtube" || data.args.audioOnly) return replaced;
  const media = await tx
    .selectFrom("media")
    .select("upload_date")
    .where("id", "=", rendition.media_id)
    .executeTakeFirst();
  if (media === undefined || !isNew(media.upload_date)) return replaced;
  const job: RefetchCheckJob = {
    mediaId: rendition.media_id,
    profileId: data.profileId,
    userId: fromSubscription.user_id,
    subscriptionId: fromSubscription.subscription_id,
    since: Date.now(),
  };
  await deps.queues.probe.add(
    "refetch-check",
    job,
    { key: refetchCheckKey(job.mediaId, job.profileId), delayMs: first * HOUR, attempts: 1 },
    tx,
  );
  return replaced;
}

/** Logs the replacements `afterSettled` made, once they are committed. */
export async function noteReplaced(
  deps: WorkerDeps,
  rendition: { id: string; media_id: string },
  replaced: Awaited<ReturnType<typeof afterSettled>>,
): Promise<void> {
  for (const r of replaced) {
    const heights = await deps.db
      .selectFrom("renditions")
      .select(["id", "height"])
      .where("id", "in", [r.old, rendition.id])
      .execute();
    const p = (id: string) => {
      const h = heights.find((x) => x.id === id)?.height;
      return h == null ? "the stored copy" : `${String(h)}p`;
    };
    await noteTaskEvent(deps, {
      task: "auto_refetch",
      outcome: r.kept ? "nothing" : "did_something",
      summary: r.kept
        ? `The better copy came out ${p(rendition.id)}: kept ${p(r.old)}`
        : `Replaced ${p(r.old)} with ${p(rendition.id)} for ${String(r.moved)} ${r.moved === 1 ? "entry" : "entries"}`,
      userId: r.userId,
      subscriptionId: r.subscriptionId,
      mediaId: rendition.media_id,
    });
  }
}

/** The copy the owner's entry of the video plays in this profile, the newest they added. */
function ownersCopy(deps: WorkerDeps, job: RefetchCheckJob) {
  return deps.db
    .selectFrom("library_entries as e")
    .innerJoin("renditions as r", "r.id", "e.rendition_id")
    .innerJoin("media as m", "m.id", "e.media_id")
    .select([
      "r.id",
      "r.height",
      "r.source_formats",
      "m.extractor",
      "m.video_id",
      "m.title",
      "m.webpage_url",
    ])
    .where("e.user_id", "=", job.userId)
    .where("e.media_id", "=", job.mediaId)
    .where("r.profile_id", "=", job.profileId)
    .orderBy("e.added_at", "desc")
    .executeTakeFirst();
}

type Copy = NonNullable<Awaited<ReturnType<typeof ownersCopy>>>;

/** Queues the better copy for the subscription's owner, unless one is on its way already. */
async function fetchBetter(
  deps: WorkerDeps,
  job: RefetchCheckJob,
  copy: Copy,
  url: string,
): Promise<boolean> {
  const busy = await deps.db
    .selectFrom("downloads")
    .select("id")
    .where("upgrade_of_rendition_id", "=", copy.id)
    .where("state", "in", ACTIVE)
    .executeTakeFirst();
  const profile = await getProfile(deps.db, job.profileId);
  if (busy !== undefined || profile === undefined) return false;
  const out = await deps.db.transaction().execute((tx) =>
    queueDownload(tx, {
      userId: job.userId,
      requestId: null,
      extractor: copy.extractor,
      videoId: copy.video_id,
      url,
      title: copy.title,
      profile,
      subscriptionId: job.subscriptionId,
      revision: versionRevision(profile.revision),
      upgradeOfRenditionId: copy.id,
    }),
  );
  if (out.downloadId === null) return false;
  await publishDownloadEvent(deps.db, {
    kind: "state",
    downloadId: out.downloadId,
    userId: job.userId,
  });
  await dispatchFor(deps, job.userId);
  return true;
}

/**
 * What the site would hand over now, against the copy the owner plays: a higher resolution, or
 * (with a fingerprint to compare) another file at the same one, a re-encode; null when it is the
 * same, or nothing tells.
 */
async function better(
  deps: WorkerDeps,
  copy: Copy,
  info: VideoInfo | null,
): Promise<string | null> {
  const height = info?.height ?? null;
  if (height !== null && copy.height !== null && height !== copy.height) {
    // Never a lower one (the high formats missing that time, or the profile capped lower since):
    // it would replace the better copy for everyone.
    return height > copy.height ? `${String(height)}p now` : null;
  }
  const stored = storedFingerprint(copy.source_formats);
  if (info === null || stored === null) return null;
  // Only a file known to differ: one nothing is known of would be fetched again every time.
  const now = await fingerprintOf(deps, info, copy.extractor);
  return compareSource(stored, now) === "different" ? "a new encode now" : null;
}

/** One check: what the profile would pick now, against the copy the owner plays. */
async function checkOnce(
  deps: WorkerDeps,
  job: RefetchCheckJob,
  round: string,
): Promise<Pick<TaskRun, "outcome" | "summary" | "detail"> | null> {
  const copy = await ownersCopy(deps, job);
  const profile = await getProfile(deps.db, job.profileId);
  // Gone from their library, or the profile with it: nothing to make better.
  if (copy === undefined || copy.webpage_url === null || profile === undefined) return null;
  const info = await probeAsProfile(deps, job.userId, copy.webpage_url, profile, "subscription");
  const stored = copy.height === null ? "the stored copy" : `${String(copy.height)}p`;
  const found = await better(deps, copy, info);
  if (found === null) {
    return { outcome: "nothing", summary: `Asked again (${round}): still ${stored}` };
  }
  const queued = await fetchBetter(deps, job, copy, copy.webpage_url);
  return {
    outcome: "did_something",
    summary: queued
      ? `Asked again (${round}): ${found}, fetching it to replace ${stored}`
      : `Asked again (${round}): ${found}, already being fetched`,
  };
}

/**
 * The probe queue's `refetch-check` jobs: at each of the hours after `since` it checks once, then
 * waits for the next (put back without spending an attempt), until the hours run out.
 */
export function refetchCheckProcessor(deps: WorkerDeps) {
  return async (job: { data: RefetchCheckJob }): Promise<void> => {
    const hours = deps.autoRefetchHours ?? [];
    const { since } = job.data;
    const done = hours.filter((h) => since + h * HOUR <= Date.now()).length;
    if (done > 0) {
      const startedAt = Date.now();
      const round = `${String(done)} of ${String(hours.length)}`;
      let run: Pick<TaskRun, "outcome" | "summary" | "detail"> | null;
      try {
        run = await checkOnce(deps, job.data, round);
      } catch (err) {
        // The site cools down: this round is asked once it has.
        if (err instanceof RequeueError) throw err;
        deps.logger.warn(
          { err, mediaId: job.data.mediaId },
          "asking again for a better copy failed",
        );
        run = {
          outcome: "failed",
          summary: `Asking again (${round}) failed`,
          detail: failureText(err),
        };
      }
      if (run === null) return;
      await noteTaskEvent(deps, {
        task: "auto_refetch",
        ...run,
        startedAt,
        userId: job.data.userId,
        subscriptionId: job.data.subscriptionId,
        mediaId: job.data.mediaId,
      });
    }
    const next = hours.find((h) => since + h * HOUR > Date.now());
    if (next !== undefined) throw new RequeueError(Math.max(0, since + next * HOUR - Date.now()));
  };
}
