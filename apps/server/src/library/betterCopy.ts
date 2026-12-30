import type { Transaction } from "kysely";
import type { Database } from "../db/schema.ts";
import type { ProfileRow } from "../downloads/profiles.ts";
import type { DownloadQueues, RefetchCheckJob } from "../downloads/queues.ts";

/**
 * Scheduling the checks for a better copy (docs/automation.md "A better copy when YouTube finishes
 * processing"): a subscription's new YouTube video is asked about again at each of
 * `UROBOROS_AUTO_REFETCH_HOURS`, whether its download fetched the video or took a copy already
 * stored. The checks themselves are `worker/refetchCheck.ts`'s.
 */

const HOUR = 3_600_000;
/** A video published longer ago than this is processed already: nothing to wait for. */
const NEW_FOR_DAYS = 2;

export const refetchCheckKey = (mediaId: string, profileId: string) =>
  `refetch-check|${mediaId}|${profileId}`;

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

/** A subscription's copy of a video, as its checks need it. */
export interface SubscribedCopy {
  mediaId: string;
  profileId: string;
  extractor: string;
  audioOnly: boolean;
  userId: string;
  subscriptionId: string;
}

/**
 * Adds the video's checks in `tx`, once its copy is the subscription's: a new YouTube video's, not
 * an audio-only profile's, with the hours set. Keyed per video and profile, so a check already
 * waiting is the one that goes on.
 */
export async function scheduleBetterCopy(
  ctx: { queues: DownloadQueues; autoRefetchHours?: readonly number[] | undefined },
  tx: Transaction<Database>,
  copy: SubscribedCopy,
): Promise<void> {
  const first = (ctx.autoRefetchHours ?? [])[0];
  if (first === undefined || copy.extractor !== "youtube" || copy.audioOnly) return;
  const media = await tx
    .selectFrom("media")
    .select("upload_date")
    .where("id", "=", copy.mediaId)
    .executeTakeFirst();
  if (media === undefined || !isNew(media.upload_date)) return;
  const job: RefetchCheckJob = {
    mediaId: copy.mediaId,
    profileId: copy.profileId,
    userId: copy.userId,
    subscriptionId: copy.subscriptionId,
    since: Date.now(),
  };
  await ctx.queues.probe.add(
    "refetch-check",
    job,
    { key: refetchCheckKey(job.mediaId, job.profileId), delayMs: first * HOUR, attempts: 1 },
    tx,
  );
}

/**
 * `scheduleBetterCopy` for a subscription's download that took a copy already stored (someone's
 * pasted link fetched it): no fetch settles for it, so its checks start here.
 */
export function betterCopyOfStored(
  ctx: { queues: DownloadQueues; autoRefetchHours?: readonly number[] | undefined },
  tx: Transaction<Database>,
  copy: {
    userId: string;
    subscriptionId: string;
    profile: ProfileRow;
    mediaId: string;
    extractor: string;
  },
): Promise<void> {
  return scheduleBetterCopy(ctx, tx, {
    mediaId: copy.mediaId,
    profileId: copy.profile.id,
    extractor: copy.extractor.toLowerCase(),
    audioOnly: copy.profile.audio_only,
    userId: copy.userId,
    subscriptionId: copy.subscriptionId,
  });
}
