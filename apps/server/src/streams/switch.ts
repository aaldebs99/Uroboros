import type { StreamQuality, StreamSwitch } from "@uroboros/contract";
import { sql, type Kysely } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import { notify } from "../db/notifications.ts";
import type { StreamContext } from "./context.ts";
import { liveStreamKey, pullJobKey } from "./keys.ts";
import { activeStreamFor, type NewStream } from "./link.ts";
import { NO_OFFERS, type Offers, planForSwitch } from "./offers.ts";
import { allowedCodecs, type StreamPlan } from "./plan.ts";
import type { ViewRow } from "./views.ts";

/**
 * Switching a stream's quality while it plays, and a video on demand's jumps (docs/streams.md
 * "Switching quality"). A video on demand is one person's own pull, which starts again at the new
 * quality where they are, as a jump does; a live stream's viewers share a pull at each height, so
 * its switch moves the view to the pull at the new one, the old playing on until that has a part.
 */

/** Tries before giving up when the stream under a key keeps stopping as a view moves to it. */
const SWITCH_TRIES = 3;

/**
 * Restarts a video on demand's pull at `at` (kept inside the video), at the quality and plan a
 * switch gives: the running pull hears of it at once (on the bus) and would see it at its next
 * look anyway, or a new one starts.
 */
export async function jumpTo(
  ctx: StreamContext,
  row: ViewRow,
  streamId: string,
  at: number,
  change?: { quality: StreamQuality; plan: StreamPlan },
) {
  const end = row.duration === null ? at : Math.max(0, row.duration - 1);
  await ctx.db.transaction().execute(async (tx) => {
    await tx
      .updateTable("streams")
      .set({
        wanted_from: Math.min(at, end),
        state: sql`CASE WHEN state = 'ended' THEN 'queued' ELSE state END`,
        ended_at: null,
        ...(change === undefined
          ? {}
          : { quality: change.quality, plan: JSON.stringify(change.plan) }),
      })
      .where("id", "=", streamId)
      .execute();
    if (change !== undefined) {
      await tx
        .updateTable("stream_views")
        .set({ quality: change.quality })
        .where("id", "=", row.id)
        .execute();
    }
  });
  await notify(ctx.db, "uroboros_streams", JSON.stringify({ jumped: streamId }));
  await ctx.queues.stream.add("stream", { streamId }, { key: pullJobKey(streamId) });
}

/** The plan of the switch, or 409 saying why it can't be. */
function planOrRefuse(
  row: ViewRow,
  quality: StreamQuality,
  allowed: Parameters<typeof planForSwitch>[2],
): StreamPlan {
  const offers = (row.offers as Offers | null) ?? NO_OFFERS;
  const plan = planForSwitch(offers, quality, allowed, row.plan as StreamPlan);
  if (typeof plan === "string") throw new ApiError("conflict", plan);
  return plan;
}

/**
 * Moves a live view to the pull at `quality`, making it when there is none: at once when it has a
 * part to play, else once it has (`settleSwitch`), the view waiting on it meanwhile. The new pull's
 * row is held while the view moves, as a link holds it, so a pull stopping for want of viewers
 * either sees the view or is over before it.
 */
async function switchLive(
  ctx: StreamContext,
  row: ViewRow,
  streamId: string,
  quality: StreamQuality,
  userId: string,
): Promise<void> {
  if (row.stream_state === "ended") throw new ApiError("conflict", "The broadcast has ended.");
  // A live stream is H.264, shared whatever its viewers' browsers decode.
  const plan = planOrRefuse(row, quality, ["h264"]);
  if (quality === row.stream_quality) {
    await ctx.db
      .updateTable("stream_views")
      .set({ next_stream_id: null, switch_error: null })
      .where("id", "=", row.id)
      .execute();
    return;
  }
  const from = await ctx.db
    .selectFrom("streams")
    .select([
      "url",
      "extractor",
      "video_id",
      "title",
      "channel",
      "thumbnail_url",
      "info",
      "offers",
      "ad_relay_proxies",
    ])
    .where("id", "=", streamId)
    .executeTakeFirstOrThrow();
  // An ad-free Twitch pull stays ad-free at the new height, through the same proxies.
  const next: NewStream = {
    key: liveStreamKey(from.extractor, from.video_id, quality, from.ad_relay_proxies !== null),
    mode: "live",
    quality,
    url: from.url,
    extractor: from.extractor,
    videoId: from.video_id,
    title: from.title,
    channel: from.channel,
    thumbnailUrl: from.thumbnail_url,
    duration: null,
    info: from.info,
    plan,
    offers: from.offers as Offers,
    startedBy: userId,
    adRelayProxies: from.ad_relay_proxies,
  };
  for (let i = 0; i < SWITCH_TRIES; i++) {
    const moved = await ctx.db.transaction().execute(async (tx) => {
      const target = await activeStreamFor(tx, next);
      if (target === null) return null;
      const part = await tx
        .selectFrom("stream_segments")
        .select("n")
        .where("stream_id", "=", target.id)
        .limit(1)
        .executeTakeFirst();
      await tx
        .updateTable("stream_views")
        .set(
          part === undefined
            ? { next_stream_id: target.id, switch_error: null }
            : { stream_id: target.id, quality, next_stream_id: null, switch_error: null },
        )
        .where("id", "=", row.id)
        .execute();
      return target.id;
    });
    if (moved !== null) {
      // A pull already running for the key absorbs this.
      await ctx.queues.stream.add("stream", { streamId: moved }, { key: pullJobKey(moved) });
      return;
    }
  }
  throw new Error(`the stream ${next.key} kept stopping as a view switched to it`);
}

/**
 * Switches the view's stream to `body.quality`: a video on demand goes on from `body.at` (400
 * without it) at the new quality; a live stream moves to the pull at it. 409 for a quality it
 * doesn't offer in a codec the browser plays, or a broadcast that ended.
 */
export async function switchQuality(
  ctx: StreamContext,
  row: ViewRow,
  streamId: string,
  body: StreamSwitch,
  userId: string,
): Promise<void> {
  if (row.mode === "live") {
    await switchLive(ctx, row, streamId, body.quality, userId);
    return;
  }
  if (body.at === undefined) {
    throw new ApiError("bad_request", "a video on demand's switch says where it plays (at)");
  }
  const plan = planOrRefuse(row, body.quality, allowedCodecs(body.videoCodecs));
  await jumpTo(ctx, row, streamId, body.at, { quality: body.quality, plan });
}

/**
 * Settles the view's live switch, if one waits: moved to the new pull once it has a part (the old
 * pull then stops for want of viewers), or given up with the new pull's error once it failed or
 * stopped. The page asks four times a second while one waits.
 */
export async function settleSwitch(db: Kysely<Database>, viewId: string): Promise<void> {
  const next = await db
    .selectFrom("stream_views as v")
    .innerJoin("streams as s", "s.id", "v.next_stream_id")
    .select(["s.id", "s.state", "s.quality", "s.error_message"])
    .select((eb) =>
      eb
        .exists(
          eb.selectFrom("stream_segments as g").select("g.n").whereRef("g.stream_id", "=", "s.id"),
        )
        .as("has_part"),
    )
    .where("v.id", "=", viewId)
    .executeTakeFirst();
  if (next === undefined) return;
  const waiting = db
    .updateTable("stream_views")
    .where("id", "=", viewId)
    .where("next_stream_id", "=", next.id);
  if (next.state === "failed" || next.state === "stopped") {
    await waiting
      .set({ next_stream_id: null, switch_error: next.error_message ?? "The switch failed." })
      .execute();
  } else if (next.has_part && (next.state === "running" || next.state === "ended")) {
    await waiting
      .set({ stream_id: next.id, quality: next.quality, next_stream_id: null, switch_error: null })
      .execute();
  }
}
