import type { Kysely, Selectable } from "kysely";
import { newSecret } from "../auth/secrets.ts";
import type { Database } from "../db/schema.ts";
import type { WebsubTopicsTable } from "../db/websubSchema.ts";
import type { DownloadContext } from "../downloads/dispatch.ts";
import { YOUTUBE_EXTRACTORS } from "../subscriptions/watch/choice.ts";
import { askHub, callbackOf, type FetchHub } from "./hub.ts";

/**
 * WebSub subscriptions (docs/automation.md#watching-for-new-videos), a leader duty: every minute
 * the leader makes Google's hub subscriptions match the channels whose subscriptions watch by push.
 * It subscribes a channel newly wanted, renews a lease ending within a day (or one the hub never
 * confirmed, an hour after asking), subscribes again when the public URL changed, and unsubscribes
 * a channel no longer wanted. Without a public URL there is nothing for the hub to call back on:
 * the rows go, and those subscriptions watch the feed.
 */

/** How often the leader looks over the hub subscriptions. */
export const WEBSUB_EVERY_MS = 60_000;
/** An ask the hub hasn't confirmed is made again after this long. */
const RETRY_MS = 60 * 60_000;
/** A lease ending sooner than this is renewed. */
const RENEW_MS = 24 * 60 * 60_000;
/** An unsubscribe the hub never confirmed is forgotten after this long. */
const FORGET_MS = 24 * 60 * 60_000;

type TopicRow = Selectable<WebsubTopicsTable>;

const CHANNEL_ID = /^UC[\w-]{22}$/;

/**
 * The channels whose subscriptions watch by push: enabled, on a schedule (a Manual one runs nothing
 * on its own), their owners active.
 */
async function wantedChannels(db: Kysely<Database>): Promise<Set<string>> {
  const rows = await db
    .selectFrom("subscriptions as s")
    .innerJoin("users as u", "u.id", "s.user_id")
    .select("s.source_id")
    .distinct()
    .where("s.watch", "=", "push")
    .where("s.kind", "=", "channel")
    .where("s.extractor", "in", YOUTUBE_EXTRACTORS)
    .where("s.enabled", "=", true)
    .where((eb) => eb.or([eb("s.interval_minutes", "is not", null), eb("s.cron", "is not", null)]))
    .where("u.disabled_at", "is", null)
    .where("u.revoked_at", "is", null)
    .execute();
  return new Set(rows.map((r) => r.source_id).filter((id) => CHANNEL_ID.test(id)));
}

/** Asks the hub, noting when and how it went. */
async function ask(
  ctx: DownloadContext,
  row: Pick<TopicRow, "id" | "channel_id" | "secret">,
  mode: "subscribe" | "unsubscribe",
  callback: string,
  fetchImpl?: FetchHub,
): Promise<void> {
  await ctx.db
    .updateTable("websub_topics")
    .set({ wanted: mode, callback, requested_at: new Date() })
    .where("id", "=", row.id)
    .execute();
  const error = await askHub(
    { mode, channelId: row.channel_id, callback, secret: row.secret },
    fetchImpl,
  );
  await ctx.db.updateTable("websub_topics").set({ error }).where("id", "=", row.id).execute();
  if (error !== null) {
    ctx.logger.info({ channelId: row.channel_id, mode, error }, "asking YouTube's hub failed");
  }
}

/** A channel newly wanted: its row, with a random callback token and secret, then the ask. */
async function subscribeNew(
  ctx: DownloadContext,
  base: string,
  channelId: string,
  fetchImpl?: FetchHub,
): Promise<void> {
  const token = newSecret();
  const row = await ctx.db
    .insertInto("websub_topics")
    .values({
      channel_id: channelId,
      token,
      secret: newSecret(),
      callback: callbackOf(base, token),
    })
    .onConflict((oc) => oc.column("channel_id").doNothing())
    .returning(["id", "channel_id", "secret", "callback"])
    .executeTakeFirst();
  if (row !== undefined) await ask(ctx, row, "subscribe", row.callback, fetchImpl);
}

/** Keeps one row as wanted: renewed, moved to a new callback, unsubscribed or forgotten. */
async function keep(
  ctx: DownloadContext,
  base: string,
  row: TopicRow,
  wanted: boolean,
  fetchImpl?: FetchHub,
): Promise<void> {
  const now = Date.now();
  const since = now - row.requested_at.getTime();
  if (!wanted) {
    if (row.wanted === "subscribe") {
      await ask(ctx, row, "unsubscribe", row.callback, fetchImpl);
    } else if (since > FORGET_MS) {
      await ctx.db.deleteFrom("websub_topics").where("id", "=", row.id).execute();
    }
    return;
  }
  const callback = callbackOf(base, row.token);
  const ending = row.lease_until === null || row.lease_until.getTime() - now < RENEW_MS;
  if (row.wanted === "unsubscribe" || row.callback !== callback || (ending && since > RETRY_MS)) {
    await ask(ctx, row, "subscribe", callback, fetchImpl);
  }
}

/** One pass per call (the duty's `pass`). */
export function websubReconciler(ctx: DownloadContext, fetchImpl?: FetchHub): () => Promise<void> {
  return async () => {
    const base = ctx.publicBaseUrl ?? null;
    if (base === null) {
      await ctx.db.deleteFrom("websub_topics").execute();
      return;
    }
    const wanted = await wantedChannels(ctx.db);
    const rows = await ctx.db.selectFrom("websub_topics").selectAll().execute();
    const known = new Set(rows.map((r) => r.channel_id));
    for (const channelId of wanted) {
      if (!known.has(channelId)) await subscribeNew(ctx, base, channelId, fetchImpl);
    }
    for (const row of rows) await keep(ctx, base, row, wanted.has(row.channel_id), fetchImpl);
  };
}
