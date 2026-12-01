import { sql } from "kysely";
import type { DownloadContext } from "../downloads/dispatch.ts";
import type { JobQueue } from "../jobs/queues.ts";
import type { Database } from "../db/schema.ts";
import type { Kysely } from "kysely";
import { nextCheckAfter } from "../subscriptions/schedule.ts";

/**
 * Saved stream channels' background live checks (docs/streams.md#channels), a leader duty: every
 * few seconds the leader looks for channels whose next check is due, and claims each with a
 * conditional update that moves its next check on, as subscriptions' checks are claimed
 * (subscriptions/due.ts). Missed checks are skipped, never replayed.
 */

/** How often the leader looks for due live checks. */
export const LIVE_DUE_EVERY_MS = 5000;
/** Checks queued per pass at most; the rest wait for the next pass. */
const BATCH = 200;

export interface LiveCheckJob {
  channelId: string;
}

/** A channel's live check: one at a time, and a check asked for now folds into a waiting one. */
export const liveCheckKey = (channelId: string): string => `live|${channelId}`;

/** Queues a channel's live check now; false when one was waiting already. */
export async function checkLiveNow(
  q: JobQueue<LiveCheckJob>,
  channelId: string,
  on?: Kysely<Database>,
): Promise<boolean> {
  return q.add("check", { channelId }, { key: liveCheckKey(channelId) }, on);
}

/** How recent a check of a channel never checked in the background is while its person looks. */
export const LOOK_FRESH_MS = 5 * 60_000;

/**
 * Checks the person's channels never checked in the background (or only `channelId`, if it is one
 * of them) whose last check is over LOOK_FRESH_MS old: they are looking at them (Streams or the
 * Library open, or watching one). Returns how many checks it queued.
 */
export async function checkLooked(
  ctx: DownloadContext,
  userId: string,
  channelId?: string,
): Promise<number> {
  const before = new Date(Date.now() - LOOK_FRESH_MS);
  let stale = ctx.db
    .selectFrom("stream_channels")
    .select("id")
    .where("user_id", "=", userId)
    .where("check_minutes", "is", null)
    .where((eb) => eb.or([eb("last_checked_at", "is", null), eb("last_checked_at", "<", before)]));
  if (channelId !== undefined) stale = stale.where("id", "=", channelId);
  let queued = 0;
  for (const { id } of await stale.execute()) {
    if (await checkLiveNow(ctx.queues.live, id)) queued++;
  }
  return queued;
}

/** Queues every due live check of a channel with an active owner; returns how many. */
export async function checkDueChannels(ctx: DownloadContext): Promise<number> {
  const due = await ctx.db
    .selectFrom("stream_channels as c")
    .innerJoin("users as u", "u.id", "c.user_id")
    .select([
      sql<Date>`now()`.as("now"),
      "c.id",
      // Compared as text, since a JS Date drops microseconds.
      sql<string>`c.next_check_at::text`.as("expected"),
      sql<Date>`c.next_check_at`.as("due"),
      sql<number>`c.check_minutes`.as("minutes"),
    ])
    .where("c.next_check_at", "<=", sql<Date>`now()`)
    .where("c.check_minutes", "is not", null)
    .where("u.disabled_at", "is", null)
    .where("u.revoked_at", "is", null)
    .orderBy("c.next_check_at")
    .limit(BATCH)
    .execute();
  let queued = 0;
  for (const row of due) {
    const schedule = { interval_minutes: row.minutes, cron: null, cron_tz: null };
    // The claim and the check commit together: a claimed tick always has its check.
    const won = await ctx.db.transaction().execute(async (tx) => {
      const claimed = await tx
        .updateTable("stream_channels")
        .set({ next_check_at: nextCheckAfter(schedule, row.due, row.now) })
        .where("id", "=", row.id)
        .where(sql<boolean>`next_check_at = ${row.expected}::timestamptz`)
        .executeTakeFirst();
      if (claimed.numUpdatedRows === 0n) return false;
      await checkLiveNow(ctx.queues.live, row.id, tx);
      return true;
    });
    if (won) queued++;
  }
  return queued;
}
