import type { VideoInfo } from "@uroboros/ytdlp";
import { sql, type Transaction } from "kysely";
import type { Database } from "../db/schema.ts";
import { dispatchFor, queueDownload } from "../downloads/dispatch.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import { isOwnRevision } from "../downloads/ownCopy.ts";
import { getProfile } from "../downloads/profiles.ts";
import type { FetchJob, RefetchCheckJob } from "../downloads/queues.ts";
import { failureText, noteTaskEvent, type TaskRun } from "../health/taskEvents.ts";
import { RequeueError } from "../jobs/errors.ts";
import { scheduleBetterCopy } from "../library/betterCopy.ts";
import { compareSource, storedFingerprint } from "../library/fingerprint.ts";
import { REJECTED, replaceRendition, versionRevision } from "../library/versions.ts";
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
const ACTIVE = ["queued", "running"] as const;

export { refetchCheckKey } from "../library/betterCopy.ts";

/** A settled download, as the fetch's settle hands it over. */
interface Settled {
  user_id: string;
  subscription_id: string | null;
  version_for_entry_id: string | null;
  upgrade_of_rendition_id: string | null;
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
    // Marked as no download's copy (`partsOf`), so none takes it before the reaper does.
    if (kept) {
      await tx
        .updateTable("renditions")
        .set({ profile_revision: sql<string>`profile_revision || ${REJECTED}` })
        .where("id", "=", rendition.id)
        .execute();
    }
    const moved = kept ? 0 : await replaceRendition(tx, old, rendition.id);
    replaced.push({ old, userId: r.user_id, subscriptionId: r.subscription_id, moved, kept });
  }
  const fromSubscription = rows.find(
    (r) =>
      r.subscription_id !== null &&
      r.version_for_entry_id === null &&
      r.upgrade_of_rendition_id === null,
  );
  if (fromSubscription?.subscription_id == null) return replaced;
  // Got with a person's own cookies: asked again without them, the site would only refuse.
  if (isOwnRevision(data.revision)) return replaced;
  await scheduleBetterCopy(deps, tx, {
    mediaId: rendition.media_id,
    profileId: data.profileId,
    extractor: data.extractor,
    audioOnly: data.args.audioOnly,
    userId: fromSubscription.user_id,
    subscriptionId: fromSubscription.subscription_id,
  });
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

/**
 * The copy a round asks about: of the people whose subscription brought the video in this profile
 * (and the job's own person, whose subscription may since be gone), the one playing the lowest
 * copy, so one of them removing the video or refetching it by hand leaves the others' checks going
 * on. Undefined once none has it.
 */
function roundCopy(deps: WorkerDeps, job: RefetchCheckJob) {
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
      "e.user_id",
      "e.subscription_id",
    ])
    .where("e.media_id", "=", job.mediaId)
    .where("r.profile_id", "=", job.profileId)
    .where((eb) =>
      eb.or([eb("e.subscription_id", "is not", null), eb("e.user_id", "=", job.userId)]),
    )
    .orderBy(sql`r.height ASC NULLS LAST`)
    .orderBy(sql`e.user_id = ${job.userId}::uuid DESC`)
    .orderBy("e.added_at", "asc")
    .executeTakeFirst();
}

type Copy = NonNullable<Awaited<ReturnType<typeof roundCopy>>>;

/** Whom a round runs for: the person whose copy it asks about, and their subscription. */
interface Subject {
  userId: string;
  subscriptionId: string | null;
}

/** A round's outcome, for Events, and whom it ran for. */
interface Round {
  run: Pick<TaskRun, "outcome" | "summary" | "detail">;
  subject: Subject;
}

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

/** One check: what the profile would pick now, against the lowest copy a subscriber plays. */
async function checkOnce(
  deps: WorkerDeps,
  job: RefetchCheckJob,
  round: string,
): Promise<Round | null> {
  const copy = await roundCopy(deps, job);
  const profile = await getProfile(deps.db, job.profileId);
  // Gone from every subscriber's library, or the profile with it: nothing to make better.
  if (copy === undefined || copy.webpage_url === null || profile === undefined) return null;
  const subject = { userId: copy.user_id, subscriptionId: copy.subscription_id };
  const info = await probeAsProfile(
    deps,
    subject.userId,
    copy.webpage_url,
    profile,
    "subscription",
  );
  const stored = copy.height === null ? "the stored copy" : `${String(copy.height)}p`;
  const found = await better(deps, copy, info);
  if (found === null) {
    return {
      run: { outcome: "nothing", summary: `Asked again (${round}): still ${stored}` },
      subject,
    };
  }
  const queued = await fetchBetter(deps, { ...job, ...subject }, copy, copy.webpage_url);
  return {
    run: {
      outcome: "did_something",
      summary: queued
        ? `Asked again (${round}): ${found}, fetching it to replace ${stored}`
        : `Asked again (${round}): ${found}, already being fetched`,
    },
    subject,
  };
}

/**
 * The job's own person, for a round that failed before it knew whose copy it asked about: with its
 * subscription, or none once that is deleted (a logged run naming a deleted one can't be written).
 */
async function jobSubject(deps: WorkerDeps, job: RefetchCheckJob): Promise<Subject> {
  if (job.subscriptionId === null) return { userId: job.userId, subscriptionId: null };
  const sub = await deps.db
    .selectFrom("subscriptions")
    .select("id")
    .where("id", "=", job.subscriptionId)
    .executeTakeFirst();
  return { userId: job.userId, subscriptionId: sub?.id ?? null };
}

/**
 * The probe queue's `refetch-check` jobs: at each of the hours after `since` it checks once, then
 * waits for the next (put back without spending an attempt), until the hours run out.
 */
export function refetchCheckProcessor(deps: WorkerDeps) {
  return async (queued: { data: RefetchCheckJob }): Promise<void> => {
    const hours = deps.autoRefetchHours ?? [];
    const { since } = queued.data;
    const done = hours.filter((h) => since + h * HOUR <= Date.now()).length;
    if (done > 0) {
      const job = queued.data;
      const startedAt = Date.now();
      const round = `${String(done)} of ${String(hours.length)}`;
      let outcome: Round | null;
      try {
        outcome = await checkOnce(deps, job, round);
      } catch (err) {
        // The site cools down: this round is asked once it has.
        if (err instanceof RequeueError) throw err;
        deps.logger.warn({ err, mediaId: job.mediaId }, "asking again for a better copy failed");
        outcome = {
          run: {
            outcome: "failed",
            summary: `Asking again (${round}) failed`,
            detail: failureText(err),
          },
          subject: await jobSubject(deps, job),
        };
      }
      if (outcome === null) return;
      await noteTaskEvent(deps, {
        task: "auto_refetch",
        ...outcome.run,
        startedAt,
        ...outcome.subject,
        mediaId: job.mediaId,
      });
    }
    const next = hours.find((h) => since + h * HOUR > Date.now());
    if (next !== undefined) throw new RequeueError(Math.max(0, since + next * HOUR - Date.now()));
  };
}
