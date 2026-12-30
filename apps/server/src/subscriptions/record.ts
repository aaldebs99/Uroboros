import type { Insertable, Transaction } from "kysely";
import type { Database, SubscriptionItemsTable } from "../db/schema.ts";
import { dispatchFor, queueDownload } from "../downloads/dispatch.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import { getProfile } from "../downloads/profiles.ts";
import { betterCopyOfStored } from "../library/betterCopy.ts";
import type { WorkerDeps } from "../worker/deps.ts";
import { candidateKey, type Candidate } from "./listing.ts";
import { noticeNewVideos } from "./videoNotices.ts";
import type { SubscriptionRow } from "./store.ts";

/** What a check decided for one listed video. */
export type Decision =
  | { c: Candidate; outcome: "queue" | "existing" }
  | { c: Candidate; outcome: "filtered"; reason: string }
  | { c: Candidate; outcome: "waiting"; reason: string; dueAt: Date | null };

type ItemRow = Insertable<SubscriptionItemsTable>;

const item = (subscriptionId: string, c: Candidate) => ({
  subscription_id: subscriptionId,
  extractor: c.extractor,
  video_id: c.videoId,
  title: c.title,
  url: c.url,
});

function itemOf(subscriptionId: string, d: Decision, autoDownload: boolean): ItemRow {
  const base = item(subscriptionId, d.c);
  switch (d.outcome) {
    case "existing":
      return { ...base, outcome: "existing", reason: "there when you subscribed" };
    case "filtered":
      return { ...base, outcome: "filtered", reason: d.reason };
    case "waiting":
      return { ...base, outcome: "waiting", reason: d.reason, due_at: d.dueAt };
    case "queue":
      return { ...base, outcome: autoDownload ? "queued" : "new" };
  }
}

/**
 * Records items, replacing only `waiting` ones (a final outcome is never revisited); a waiting
 * item keeps when it was first seen, which the delay counts from.
 */
async function upsertItems(tx: Transaction<Database>, rows: ItemRow[]): Promise<void> {
  if (rows.length === 0) return;
  await tx
    .insertInto("subscription_items")
    .values(rows)
    .onConflict((oc) =>
      oc
        .columns(["subscription_id", "extractor", "video_id"])
        .doUpdateSet((eb) => ({
          title: eb.ref("excluded.title"),
          outcome: eb.ref("excluded.outcome"),
          reason: eb.ref("excluded.reason"),
          due_at: eb.ref("excluded.due_at"),
          download_id: eb.ref("excluded.download_id"),
          backfill: eb.ref("excluded.backfill"),
        }))
        .where("subscription_items.outcome", "=", "waiting"),
    )
    .execute();
}

/** Whether the subscription changed its filters (or went) after the check took it. */
async function stale(tx: Transaction<Database>, sub: SubscriptionRow): Promise<boolean> {
  // Under the row lock, so a filter edit either commits before this (and is seen) or waits.
  const now = await tx
    .selectFrom("subscriptions")
    .select("filters_changed_at")
    .where("id", "=", sub.id)
    .forUpdate()
    .executeTakeFirst();
  return (
    now === undefined ||
    new Date(now.filters_changed_at).getTime() !== new Date(sub.filters_changed_at).getTime()
  );
}

/**
 * Records every decision and queues the passing videos in one transaction, then dispatches for the
 * person. Backfill (`backfill` keys) queues at priority 1, behind pasted links, and is not "new".
 * A new video queued outside the backfill is announced once it is in the library
 * (`noticeNewVideos`). With auto-download off nothing is queued: a passing video is recorded `new`,
 * for the person to pick. Returns those videos left new outside the backfill, for the check's own
 * notification, or "stale" (nothing written) when the filters changed while the check ran.
 */
export async function recordAndQueue(
  deps: WorkerDeps,
  sub: SubscriptionRow,
  decisions: Decision[],
  backfill: ReadonlySet<string>,
): Promise<{ announce: Candidate[] } | "stale"> {
  const toQueue = sub.auto_download ? decisions.filter((d) => d.outcome === "queue") : [];
  const profile = toQueue.length === 0 ? undefined : await getProfile(deps.db, sub.profile_id);
  if (toQueue.length > 0 && profile === undefined)
    throw new Error("the subscription's profile is gone");
  const result = await deps.db.transaction().execute(async (tx) => {
    if (await stale(tx, sub)) return "stale" as const;
    const rows: ItemRow[] = [];
    const announce: Candidate[] = [];
    const ids: string[] = [];
    for (const d of decisions) {
      const old = backfill.has(candidateKey(d.c));
      const row = { ...itemOf(sub.id, d, sub.auto_download), backfill: old };
      if (d.outcome === "queue" && !sub.auto_download && !old) announce.push(d.c);
      if (d.outcome === "queue" && sub.auto_download && profile !== undefined) {
        const out = await queueDownload(tx, {
          userId: sub.user_id,
          requestId: null,
          extractor: d.c.extractor,
          videoId: d.c.videoId,
          url: d.c.url,
          title: d.c.title,
          profile,
          subscriptionId: sub.id,
          priority: old ? 1 : 0,
          announce: !old,
        });
        row.download_id = out.downloadId;
        if (out.downloadId !== null) ids.push(out.downloadId);
        if (out.mediaId !== null) {
          await betterCopyOfStored(deps, tx, {
            userId: sub.user_id,
            subscriptionId: sub.id,
            profile,
            mediaId: out.mediaId,
            extractor: d.c.extractor,
          });
        }
      }
      rows.push(row);
    }
    await upsertItems(tx, rows);
    return { announce, ids };
  });
  if (result === "stale") return "stale";
  for (const downloadId of result.ids) {
    await publishDownloadEvent(deps.db, {
      kind: "state",
      downloadId,
      userId: sub.user_id,
    });
  }
  // A video already stored is in the library now: its "New from" goes out here, the rest's when
  // their fetch settles.
  await noticeNewVideos(deps, result.ids);
  if (result.ids.length > 0) await dispatchFor(deps, sub.user_id);
  return { announce: result.announce };
}
