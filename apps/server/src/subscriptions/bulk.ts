import type { Subscription, SubscriptionEdit } from "@uroboros/contract";
import { ApiError } from "../api/errors.ts";
import type { DownloadContext } from "../downloads/dispatch.ts";
import { everyRow, inOneTransaction, onceEach } from "../shared/bulk.ts";
import { checkNow } from "./queue.ts";
import { listedQuery, type ListedRow } from "./store.ts";
import {
  applyEdit,
  changes,
  present,
  publishCancelled,
  removeSubscription,
} from "./subscriptions.ts";
import { wantListing } from "./watch/push.ts";

/**
 * Several of the person's subscriptions at once, all or nothing (docs/automation.md#editing-
 * several-at-once): every one is checked first, then all are written in one transaction, so one
 * refused item refuses the request and nothing changes.
 */

/** Each id's subscription of the caller's, in the order asked; any other id refuses with 404. */
async function owned(ctx: DownloadContext, userId: string, ids: readonly string[]) {
  const rows = await listedQuery(ctx.db, userId).where("s.id", "in", ids).execute();
  return everyRow(ids, rows, "subscription");
}

const titleOf = (row: ListedRow) => row.title ?? row.url;

/** A refusal about one subscription of many, saying which. */
async function about<T>(row: ListedRow, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ApiError) throw new ApiError(err.code, `${titleOf(row)}: ${err.message}`);
    throw err;
  }
}

const byId = <T extends { id: string }>(items: readonly T[]) =>
  [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Applies each subscription's own patch, all or nothing; answers them in the order asked. */
export async function updateSubscriptions(
  ctx: DownloadContext,
  userId: string,
  items: readonly SubscriptionEdit[],
): Promise<Subscription[]> {
  const ids = items.map((i) => i.id);
  const rows = await owned(ctx, userId, ids);
  const once = onceEach();
  const edits = [];
  for (const [i, { id, patch }] of items.entries()) {
    const row = rows[i] as ListedRow;
    edits.push({ id, patch, set: await about(row, () => changes(ctx, row, patch, once)) });
  }
  await inOneTransaction(ctx.db, byId(edits), (tx, edit) => applyEdit(tx, userId, edit));
  return (await owned(ctx, userId, ids)).map(present);
}

/** Unsubscribes from each, all or nothing, as one unsubscribe does (`removeSubscription`). */
export async function deleteSubscriptions(
  ctx: DownloadContext,
  userId: string,
  ids: readonly string[],
): Promise<void> {
  await owned(ctx, userId, ids);
  await inOneTransaction(
    ctx.db,
    [...ids].sort(),
    (tx, id) => removeSubscription(tx, userId, id),
    (cancelled) => publishCancelled(ctx.db, cancelled.flat()),
  );
}

/**
 * Asks for a full check of each now, all or nothing: a paused one refuses the request (409), as
 * one subscription's Check now does. A check already waiting stays the one.
 */
export async function checkSubscriptions(
  ctx: DownloadContext,
  userId: string,
  ids: readonly string[],
): Promise<Subscription[]> {
  const rows = await owned(ctx, userId, ids);
  const paused = rows.find((r) => !r.enabled);
  if (paused !== undefined) throw new ApiError("conflict", `${titleOf(paused)} is paused`);
  await inOneTransaction(ctx.db, [...ids].sort(), async (tx, id) => {
    await wantListing(tx, id);
    await checkNow(ctx.queues.automation, id, tx);
  });
  return rows.map(present);
}
