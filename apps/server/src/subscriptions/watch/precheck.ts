import type { WorkerDeps } from "../../worker/deps.ts";
import type { SubscriptionRow } from "../store.ts";
import { feedUrlOf, fetchFeed } from "./feed.ts";
import { unseen } from "./fresh.ts";
import { YOUTUBE_EXTRACTORS } from "./push.ts";

/**
 * A check reads YouTube's feed first (docs/automation.md#checks): when it shows nothing new, the
 * check ends there, with no yt-dlp. It lists in full when the feed can't answer for everything a
 * check does.
 */

/**
 * How long before the last full listing a video still counts as new: the feed and the listing
 * don't see an upload at the same moment, so a video just out may have missed the listing.
 */
const SLACK_MS = 60 * 60_000;

/** Whether a video it holds back (a wait, an upcoming stream, one to check again) is due. */
async function waitingDue(deps: WorkerDeps, subscriptionId: string): Promise<boolean> {
  const row = await deps.db
    .selectFrom("subscription_items")
    .select("video_id")
    .where("subscription_id", "=", subscriptionId)
    .where("outcome", "=", "waiting")
    .where((eb) => eb.or([eb("due_at", "is", null), eb("due_at", "<=", new Date())]))
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * Whether the check must list with yt-dlp: always for another site's subscription, a feed YouTube
 * keeps no newest-first feed of (a playlist, a Podcasts tab), a feed's first check, after a push or
 * Check now (`listed_at` null), while a video held back is due, or when the feed fails; otherwise
 * only when the feed shows a video not seen, out since a little before the last full listing (a
 * video the listing never shows, members-only say, stops counting once one ran after it came out).
 */
export async function needsListing(deps: WorkerDeps, sub: SubscriptionRow): Promise<boolean> {
  const listedAt = sub.listed_at;
  if (!YOUTUBE_EXTRACTORS.includes(sub.extractor) || listedAt === null) return true;
  const urls = sub.feeds.map((f) => ((f.primedAt ?? null) === null ? null : feedUrlOf(sub, f)));
  if (urls.length === 0 || urls.some((u) => u === null)) return true;
  if (await waitingDue(deps, sub.id)) return true;
  let entries;
  try {
    entries = (await Promise.all(urls.map((u) => fetchFeed(u ?? "", deps.fetchFeed)))).flat();
  } catch (err) {
    deps.logger.info({ err, subscriptionId: sub.id }, "YouTube's feed failed: listing in full");
    return true;
  }
  const since = new Date(listedAt).getTime() - SLACK_MS;
  const newer = entries.filter((e) => e.published !== null && e.published.getTime() > since);
  const fresh = await unseen(
    deps.db,
    sub.id,
    newer.map((e) => e.videoId),
  );
  return fresh.length > 0;
}
