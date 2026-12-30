import { createHmac } from "node:crypto";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { isSecretShape, safeEqual } from "../auth/secrets.ts";
import type { DownloadContext } from "../downloads/dispatch.ts";
import { checkNow } from "../subscriptions/queue.ts";
import { type AtomEntry, parseAtom } from "../subscriptions/watch/atom.ts";
import { unseen } from "../subscriptions/watch/fresh.ts";
import { wantListing, YOUTUBE_EXTRACTORS } from "../subscriptions/watch/push.ts";
import { utcText } from "../health/taskEvents.ts";
import { noteWebsub } from "./events.ts";
import { LEASE_S, topicOf } from "./hub.ts";

/**
 * The callback Google's WebSub hub calls (docs/automation.md#checks), one per
 * channel at `/api/public/websub/<token>`: outside sign-in, like every `/api/public/` path, since
 * the hub has no session. A GET is the hub verifying a subscription Uroboros asked for (it echoes
 * the challenge only for the topic and mode asked); a POST is a notification, taken only when
 * signed with the channel's secret. Plain routes, not in the OpenAPI document: a hub's protocol,
 * not the app's API.
 */

const PATH = "/api/public/websub/:token";

async function topicByToken(ctx: DownloadContext, token: string | undefined) {
  if (token === undefined || !isSecretShape(token)) return undefined;
  return ctx.db
    .selectFrom("websub_topics")
    .selectAll()
    .where("token", "=", token)
    .executeTakeFirst();
}

/** Whether `header` (`sha1=<hex>`, or a SHA-2) is `body`'s HMAC under `secret`. */
function signedBy(secret: string, body: Buffer, header: string | undefined): boolean {
  const match = /^(sha1|sha256|sha384|sha512)=([0-9a-f]+)$/i.exec(header ?? "");
  if (match?.[1] === undefined || match[2] === undefined) return false;
  const expected = createHmac(match[1].toLowerCase(), secret).update(body).digest("hex");
  return safeEqual(expected, match[2].toLowerCase());
}

/**
 * Queues a check, a full listing (YouTube's feed may not show the video yet), for each subscription
 * checking `channelId` by push that a pushed video is new to (an edit of an old one's title is not);
 * how many.
 */
async function checkPushed(
  ctx: DownloadContext,
  channelId: string,
  entries: readonly AtomEntry[],
): Promise<number> {
  const subs = await ctx.db
    .selectFrom("subscriptions as s")
    .innerJoin("users as u", "u.id", "s.user_id")
    .select("s.id")
    .where("s.source_id", "=", channelId)
    .where("s.push", "=", true)
    .where("s.kind", "=", "channel")
    .where("s.extractor", "in", YOUTUBE_EXTRACTORS)
    .where("s.enabled", "=", true)
    .where("u.disabled_at", "is", null)
    .where("u.revoked_at", "is", null)
    .execute();
  let queued = 0;
  const videoIds = entries.map((e) => e.videoId);
  for (const sub of subs) {
    if ((await unseen(ctx.db, sub.id, videoIds)).length === 0) continue;
    await wantListing(ctx.db, sub.id);
    await checkNow(ctx.queues.automation, sub.id);
    queued++;
  }
  return queued;
}

export function registerWebsubRoutes(app: OpenAPIHono, ctx: DownloadContext | undefined): void {
  if (ctx === undefined) return;

  app.get(PATH, async (c) => {
    const row = await topicByToken(ctx, c.req.param("token"));
    const mode = c.req.query("hub.mode");
    const challenge = c.req.query("hub.challenge");
    if (row === undefined || c.req.query("hub.topic") !== topicOf(row.channel_id)) {
      return c.body(null, 404);
    }
    if (mode === "denied") {
      const reason = c.req.query("hub.reason") ?? "no reason given";
      await ctx.db
        .updateTable("websub_topics")
        .set({ error: `the hub denied it: ${reason}` })
        .where("id", "=", row.id)
        .execute();
      await noteWebsub(ctx, row.channel_id, {
        outcome: "failed",
        summary: "YouTube's hub denied push",
        detail: reason,
      });
      return c.body(null, 204);
    }
    if (mode !== row.wanted || challenge === undefined) return c.body(null, 404);
    if (mode === "unsubscribe") {
      await ctx.db.deleteFrom("websub_topics").where("id", "=", row.id).execute();
      await noteWebsub(ctx, row.channel_id, {
        outcome: "did_something",
        summary: "YouTube's hub confirmed push stopped",
      });
    } else {
      const lease = Number(c.req.query("hub.lease_seconds"));
      const seconds = Number.isFinite(lease) && lease > 0 ? lease : LEASE_S;
      const until = new Date(Date.now() + seconds * 1000);
      await ctx.db
        .updateTable("websub_topics")
        .set({ lease_until: until, error: null })
        .where("id", "=", row.id)
        .execute();
      await noteWebsub(ctx, row.channel_id, {
        outcome: "did_something",
        summary: `YouTube's hub confirmed push until ${utcText(until)}`,
      });
    }
    return c.text(challenge, 200);
  });

  app.post(PATH, async (c) => {
    const row = await topicByToken(ctx, c.req.param("token"));
    if (row === undefined) return c.body(null, 404);
    const body = Buffer.from(await c.req.raw.arrayBuffer());
    // A notification not signed with our secret is ignored, but still answered 2xx (WebSub).
    if (
      row.wanted !== "subscribe" ||
      !signedBy(row.secret, body, c.req.header("x-hub-signature"))
    ) {
      return c.body(null, 204);
    }
    const ours = parseAtom(body.toString("utf8")).entries.filter(
      (e) => e.channelId === null || e.channelId === row.channel_id,
    );
    await ctx.db
      .updateTable("websub_topics")
      .set({ notified_at: new Date() })
      .where("id", "=", row.id)
      .execute();
    const queued = await checkPushed(ctx, row.channel_id, ours);
    if (queued > 0) {
      ctx.logger.info({ channelId: row.channel_id, queued }, "YouTube pushed a new video");
    }
    return c.body(null, 204);
  });
}
