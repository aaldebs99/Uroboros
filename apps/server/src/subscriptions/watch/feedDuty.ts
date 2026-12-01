import { sql } from "kysely";
import type { FeedJson } from "../../db/schema.ts";
import type { DownloadContext } from "../../downloads/dispatch.ts";
import { checkNow } from "../queue.ts";
import { type FetchFeed, FeedUnavailable, feedUrls, fetchFeed } from "./feed.ts";
import { freshVideos } from "./fresh.ts";

/**
 * Feed looks (docs/automation.md#watching-for-new-videos), a leader duty: every minute the leader
 * claims the watched YouTube subscriptions whose feed it last looked at over 15 minutes ago, looks
 * at each one's feed, and queues a check for one showing a video it hasn't seen. A claim moves
 * `feed_looked_at` on before the look, so a look that fails waits its 15 minutes too, and a pass
 * racing another (a new leader) looks at nothing twice.
 */

/** How often the leader looks for feeds due a look. */
export const FEED_EVERY_MS = 60_000;
/** How long a feed's look stands: Google caches the feed as long. */
const LOOK_EVERY_S = 15 * 60;
/** Feeds looked at per pass at most; the rest wait for the next pass. */
const BATCH = 30;
/** Subscriptions looked at together. */
const AT_ONCE = 3;
/** How long looks stop after YouTube answers 429. */
const PAUSE_MS = 30 * 60_000;

interface Claimed {
  id: string;
  kind: "channel" | "playlist";
  source_id: string;
  feeds: FeedJson[];
  last_checked_at: Date | null;
}

/**
 * Claims the subscriptions due a look: a YouTube source's, enabled, on a schedule (a Manual one
 * runs nothing on its own), checked once already, no check holding it, not watched by a push the
 * hub has confirmed, its owner active.
 */
async function claimLooks(ctx: DownloadContext): Promise<Claimed[]> {
  const claimed = await sql<Claimed>`
    UPDATE subscriptions SET feed_looked_at = now()
    WHERE id IN (
      SELECT s.id FROM subscriptions s JOIN users u ON u.id = s.user_id
      WHERE s.enabled AND (s.interval_minutes IS NOT NULL OR s.cron IS NOT NULL)
        AND s.extractor IN ('youtube', 'youtubetab') AND s.last_checked_at IS NOT NULL
        AND (s.lease_until IS NULL OR s.lease_until < now())
        AND (s.feed_looked_at IS NULL
          OR s.feed_looked_at <= now() - make_interval(secs => ${LOOK_EVERY_S}))
        AND NOT (s.watch = 'push' AND s.kind = 'channel' AND EXISTS (
          SELECT 1 FROM websub_topics w WHERE w.channel_id = s.source_id
            AND w.wanted = 'subscribe' AND w.lease_until > now()))
        AND u.disabled_at IS NULL AND u.revoked_at IS NULL
      ORDER BY s.feed_looked_at NULLS FIRST LIMIT ${BATCH}
      FOR UPDATE OF s SKIP LOCKED)
    RETURNING id, kind, source_id, feeds, last_checked_at`.execute(ctx.db);
  return claimed.rows;
}

/** Looks at one subscription's feeds; whether a check was queued. */
async function lookAt(ctx: DownloadContext, sub: Claimed, fetchImpl?: FetchFeed): Promise<boolean> {
  const entries = [];
  for (const url of feedUrls(sub)) entries.push(...(await fetchFeed(url, fetchImpl)));
  const fresh = await freshVideos(ctx.db, sub, entries);
  if (fresh.length === 0) return false;
  await checkNow(ctx.queues.automation, sub.id);
  ctx.logger.info(
    { subscriptionId: sub.id, videos: fresh.length },
    "a subscription's feed shows new videos",
  );
  return true;
}

/** One pass of feed looks per call (the duty's `pass`); how many checks it queued. */
export function feedWatcher(ctx: DownloadContext, fetchImpl?: FetchFeed): () => Promise<number> {
  let pausedUntil = 0;
  return async () => {
    if (Date.now() < pausedUntil) return 0;
    const due = await claimLooks(ctx);
    let queued = 0;
    for (let i = 0; i < due.length; i += AT_ONCE) {
      const batch = due.slice(i, i + AT_ONCE);
      const results = await Promise.allSettled(batch.map((sub) => lookAt(ctx, sub, fetchImpl)));
      for (const [j, result] of results.entries()) {
        if (result.status === "fulfilled") {
          if (result.value) queued++;
          continue;
        }
        const err: unknown = result.reason;
        if (err instanceof FeedUnavailable && err.status === 429) {
          pausedUntil = Date.now() + PAUSE_MS;
          ctx.logger.info("YouTube's feed answered 429: feed looks stop for 30 minutes");
          return queued;
        }
        ctx.logger.info({ err, subscriptionId: batch[j]?.id }, "a subscription's feed look failed");
      }
    }
    return queued;
  };
}
