import { randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import type { Database } from "../src/db/schema.ts";

/** Rows a subscription's tests set up and read back: its items, downloads and library entries. */

/** Each item's outcome, by video id. */
export async function outcomes(db: Kysely<Database>, subscriptionId: string): Promise<string[]> {
  const rows = await db
    .selectFrom("subscription_items")
    .select("outcome")
    .where("subscription_id", "=", subscriptionId)
    .orderBy("video_id")
    .execute();
  return rows.map((r) => r.outcome);
}

/** An item a check recorded with `outcome`. */
export async function item(
  db: Kysely<Database>,
  subscriptionId: string,
  videoId: string,
  outcome: "filtered" | "queued" | "waiting" | "new",
): Promise<void> {
  await db
    .insertInto("subscription_items")
    .values({
      subscription_id: subscriptionId,
      extractor: "youtube",
      video_id: videoId,
      url: "u",
      outcome,
    })
    .execute();
}

/** A queued download the subscription asked for; dispatched (taken by a fetch) when `dispatchedAt`. */
export async function download(
  db: Kysely<Database>,
  v: { userId: string; subscriptionId: string; profileId: string; dispatchedAt: Date | null },
): Promise<string> {
  const id = randomUUID();
  const row = await db
    .insertInto("downloads")
    .values({
      user_id: v.userId,
      profile_id: v.profileId,
      profile_revision: "rev",
      args: JSON.stringify({}),
      extractor: "youtube",
      video_id: id,
      url: `https://www.youtube.com/watch?v=${id}`,
      fetch_key: `fetch|youtube|${id}|p|rev`,
      subscription_id: v.subscriptionId,
      dispatched_at: v.dispatchedAt,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function stateOf(db: Kysely<Database>, downloadId: string): Promise<string> {
  const row = await db
    .selectFrom("downloads")
    .select("state")
    .where("id", "=", downloadId)
    .executeTakeFirstOrThrow();
  return row.state;
}

/** A library entry the subscription brought. */
export async function entry(
  db: Kysely<Database>,
  v: { userId: string; subscriptionId: string; profileId: string },
): Promise<string> {
  const m = await db
    .insertInto("media")
    .values({ extractor: "youtube", video_id: randomUUID() })
    .returning("id")
    .executeTakeFirstOrThrow();
  const r = await db
    .insertInto("renditions")
    .values({
      media_id: m.id,
      profile_id: v.profileId,
      profile_revision: "rev",
      storage_key: `media/${m.id}`,
      size_bytes: 1,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const e = await db
    .insertInto("library_entries")
    .values({
      user_id: v.userId,
      media_id: m.id,
      rendition_id: r.id,
      subscription_id: v.subscriptionId,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return e.id;
}

/** The subscription an entry came from, once it may have gone. */
export async function entrySubscription(
  db: Kysely<Database>,
  entryId: string,
): Promise<string | null> {
  const row = await db
    .selectFrom("library_entries")
    .select("subscription_id")
    .where("id", "=", entryId)
    .executeTakeFirstOrThrow();
  return row.subscription_id;
}
