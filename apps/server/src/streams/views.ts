import type { StreamErrorKind, StreamState, StreamView } from "@uroboros/contract";
import { sql, type Kysely } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import { ALIVE_MS } from "../transcode/bus.ts";
import { NO_OFFERS, type Offers, publicOffers } from "./offers.ts";
import { type StreamPlan, videoCodecOf } from "./plan.ts";

/** People's streams (docs/streams.md): views, each watching a pull, alive while asked about. */

/** After a page leaves, how long its view still counts: a reload finds the same stream. */
export const LEAVE_GRACE_MS = 15_000;

const secs = (ms: number) => sql<Date>`now() + make_interval(secs => ${ms / 1000})`;

/** A new view of `url`, probing and alive, at the best available until it is linked. */
export async function createView(
  db: Kysely<Database>,
  userId: string,
  url: string,
): Promise<string> {
  return db.transaction().execute(async (tx) => {
    const { id } = await tx
      .insertInto("stream_views")
      .values({ user_id: userId, url, quality: "best" })
      .returning("id")
      .executeTakeFirstOrThrow();
    await tx
      .insertInto("stream_view_live")
      .values({ view_id: id, alive_until: secs(ALIVE_MS) })
      .execute();
    return id;
  });
}

/** How many of the person's views are alive and not over. */
export async function liveViewCount(db: Kysely<Database>, userId: string): Promise<number> {
  const row = await db
    .selectFrom("stream_views as v")
    .innerJoin("stream_view_live as l", "l.view_id", "v.id")
    .leftJoin("streams as s", "s.id", "v.stream_id")
    .select((eb) => eb.fn.countAll<string>().as("n"))
    .where("v.user_id", "=", userId)
    .where("l.alive_until", ">", sql<Date>`now()`)
    // A view still being probed, or watching a stream that goes on.
    .where((eb) =>
      eb.or([
        eb("v.state", "in", ["probing", "upcoming"]),
        eb.and([eb("v.state", "=", "linked"), eb("s.state", "not in", ["stopped", "failed"])]),
      ]),
    )
    .executeTakeFirstOrThrow();
  return Number(row.n);
}

/** Pushes the view's deadline on (every request and ping does). */
export async function touchView(db: Kysely<Database>, viewId: string): Promise<void> {
  await sql`
    INSERT INTO stream_view_live (view_id, alive_until) VALUES (${viewId}, ${secs(ALIVE_MS)})
    ON CONFLICT (view_id) DO UPDATE SET alive_until = excluded.alive_until`.execute(db);
}

/** The page left: the view counts a few seconds more, for a reload, and then not. */
export async function leaveView(db: Kysely<Database>, viewId: string): Promise<void> {
  await db
    .updateTable("stream_view_live")
    .set({ alive_until: sql<Date>`least(alive_until, ${secs(LEAVE_GRACE_MS)})` })
    .where("view_id", "=", viewId)
    .execute();
}

/** Whether anyone still watches the stream: a view linked to it and alive. */
export async function streamWatched(db: Kysely<Database>, streamId: string): Promise<boolean> {
  return (await viewersOf(db, streamId)) > 0;
}

/**
 * How many watch the stream: its linked views alive, with those waiting on it for a live switch
 * (docs/streams.md "Switching quality"), so neither pull stops while the switch waits.
 */
export async function viewersOf(db: Kysely<Database>, streamId: string): Promise<number> {
  const row = await db
    .selectFrom("stream_views as v")
    .innerJoin("stream_view_live as l", "l.view_id", "v.id")
    .select((eb) => eb.fn.countAll<string>().as("n"))
    .where((eb) => eb.or([eb("v.stream_id", "=", streamId), eb("v.next_stream_id", "=", streamId)]))
    .where("v.state", "=", "linked")
    .where("l.alive_until", ">", sql<Date>`now()`)
    .executeTakeFirstOrThrow();
  return Number(row.n);
}

/** A view with what the page shows of its stream. */
export async function ownView(db: Kysely<Database>, userId: string, viewId: string) {
  const row = await db
    .selectFrom("stream_views as v")
    .leftJoin("streams as s", "s.id", "v.stream_id")
    .leftJoin("streams as next", "next.id", "v.next_stream_id")
    .select([
      "v.id",
      "v.user_id",
      "v.url",
      "v.quality",
      "v.state",
      "v.stream_id",
      "v.switch_error",
      "next.quality as next_quality",
      "v.title",
      "v.thumbnail_url",
      "v.release_at",
      "v.error_kind",
      "v.error_message",
      "v.stderr_tail",
      "s.mode",
      "s.state as stream_state",
      "s.title as stream_title",
      "s.channel",
      "s.thumbnail_url as stream_thumbnail",
      "s.duration",
      "s.error_message as stream_error",
      "s.plan",
      "s.quality as stream_quality",
      "s.offers",
    ])
    .where("v.id", "=", viewId)
    .where("v.user_id", "=", userId)
    .executeTakeFirst();
  if (row === undefined) throw new ApiError("not_found", "no such stream");
  return row;
}
export type ViewRow = Awaited<ReturnType<typeof ownView>>;

/** The page's state for a view: its own until linked, then its stream's. */
export function viewState(row: ViewRow): StreamState {
  if (row.state !== "linked") return row.state;
  return row.stream_state ?? "stopped";
}

/** What has been pulled and is still kept, and the current period: from the stored parts. */
export interface StreamProgress {
  viewers: number;
  period: { n: number; startS: number; fromS: number } | null;
  pulled: { startS: number; endS: number } | null;
}

/** Why the view failed, or null: its probe's failure, or its stream's. */
function errorOf(row: ViewRow): StreamView["error"] {
  if (row.state === "failed") {
    return {
      kind: (row.error_kind ?? "unknown") as StreamErrorKind,
      message: row.error_message ?? "the stream failed",
      stderrTail: row.stderr_tail,
    };
  }
  if (row.state === "linked" && row.stream_state === "failed") {
    return { kind: "unknown", message: row.stream_error ?? "the stream failed", stderrTail: [] };
  }
  return null;
}

/** The playlist, once the stream has a part to play. */
function masterUrlOf(row: ViewRow, state: StreamState, progress: StreamProgress): string | null {
  const playing = state === "running" || state === "ended";
  return playing && progress.pulled !== null ? `/api/streams/${row.id}/master.m3u8` : null;
}

/** The stream's video once linked, which another browser may not decode; null for audio alone. */
function videoOf(row: ViewRow): StreamView["video"] {
  if (row.state !== "linked" || row.plan === null) return null;
  const plan = row.plan as StreamPlan;
  if (!plan.hasVideo) return null;
  return { codec: videoCodecOf(plan.codecs) ?? "h264", height: plan.height };
}

/**
 * A view as the contract has it; `progress` is its stream's, when linked, and `vod` its person's
 * download of the broadcast (`vodUnderWay`).
 */
export function toStreamView(
  row: ViewRow,
  progress: StreamProgress,
  vod: StreamView["vod"] = null,
): StreamView {
  const state = viewState(row);
  const linked = row.state === "linked";
  return {
    id: row.id,
    url: row.url,
    quality: (linked ? row.stream_quality : null) ?? row.quality,
    state,
    mode: row.mode,
    title: row.stream_title ?? row.title,
    channel: row.channel,
    thumbnailUrl: row.stream_thumbnail ?? row.thumbnail_url,
    releaseAt: row.release_at?.toISOString() ?? null,
    duration: row.duration,
    period: row.mode === "on_demand" ? progress.period : null,
    pulled: progress.pulled,
    viewers: progress.viewers,
    masterUrl: masterUrlOf(row, state, progress),
    video: videoOf(row),
    streamId: linked ? row.stream_id : null,
    offers: publicOffers(linked ? ((row.offers as Offers | null) ?? NO_OFFERS) : NO_OFFERS),
    switching: row.next_quality,
    switchError: row.switch_error,
    error: errorOf(row),
    vod,
  };
}
