import type { StreamErrorKind, StreamQuality } from "@uroboros/contract";
import { sql, type Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import type { StreamMode } from "../db/streamsSchema.ts";
import type { StreamPlan } from "./plan.ts";

/** Linking people's views to pulls (docs/streams.md), and settling views that never get one. */

/** States whose stream still holds its key: a live stream that ended is watched for its replay. */
export const ACTIVE_STREAM = ["queued", "starting", "running", "ended"] as const;
/** Tries before giving up when the stream under a key keeps stopping as a view links to it. */
const LINK_TRIES = 3;

export interface NewStream {
  key: string;
  mode: StreamMode;
  quality: StreamQuality;
  url: string;
  extractor: string;
  videoId: string;
  title: string | null;
  channel: string | null;
  thumbnailUrl: string | null;
  duration: number | null;
  /** The probe's video info without its formats: what saving the stream will file. */
  info: unknown;
  plan: StreamPlan;
  startedBy: string;
}

/**
 * Links the view to the active stream under the stream's key, making it when there is none, and
 * returns its id. The stream's row is held while the view links, so a pull that stops for want of
 * viewers (it holds the row too) either sees this view or is over before it: then a new pull.
 */
export async function linkToStream(db: Kysely<Database>, viewId: string, s: NewStream) {
  for (let i = 0; i < LINK_TRIES; i++) {
    const linked = await db.transaction().execute(async (tx) => {
      await tx
        .insertInto("streams")
        .values({
          stream_key: s.key,
          mode: s.mode,
          quality: s.quality,
          url: s.url,
          extractor: s.extractor,
          video_id: s.videoId,
          title: s.title,
          channel: s.channel,
          thumbnail_url: s.thumbnailUrl,
          duration: s.duration,
          info: JSON.stringify(s.info),
          plan: JSON.stringify(s.plan),
          started_by: s.startedBy,
        })
        .onConflict((oc) => oc.column("stream_key").where("state", "in", ACTIVE_STREAM).doNothing())
        .execute();
      const row = await tx
        .selectFrom("streams")
        .select("id")
        .where("stream_key", "=", s.key)
        .where("state", "in", ACTIVE_STREAM)
        .forUpdate()
        .executeTakeFirst();
      if (row === undefined) return null;
      await tx
        .updateTable("stream_views")
        .set({ state: "linked", stream_id: row.id, title: s.title, thumbnail_url: s.thumbnailUrl })
        .where("id", "=", viewId)
        .execute();
      return row.id;
    });
    if (linked !== null) return linked;
  }
  throw new Error(`the stream ${s.key} kept stopping as a view linked to it`);
}

/** Whether the view is still watched: its page asks about it. */
export async function viewAlive(db: Kysely<Database>, viewId: string): Promise<boolean> {
  const row = await db
    .selectFrom("stream_view_live")
    .select("view_id")
    .where("view_id", "=", viewId)
    .where("alive_until", ">", sql<Date>`now()`)
    .executeTakeFirst();
  return row !== undefined;
}

export async function failView(
  db: Kysely<Database>,
  viewId: string,
  failure: { kind: StreamErrorKind; message: string; stderrTail?: string[] },
): Promise<void> {
  await db
    .updateTable("stream_views")
    .set({
      state: "failed",
      error_kind: failure.kind,
      error_message: failure.message,
      stderr_tail: failure.stderrTail ?? [],
      stopped_at: new Date(),
    })
    .where("id", "=", viewId)
    .execute();
}

export async function stopView(db: Kysely<Database>, viewId: string): Promise<void> {
  await db
    .updateTable("stream_views")
    .set({ state: "stopped", stopped_at: new Date() })
    .where("id", "=", viewId)
    .execute();
}

/** A scheduled stream: the page shows when it starts while the probe asks again. */
export async function markUpcoming(
  db: Kysely<Database>,
  viewId: string,
  o: { releaseAt: Date | null; title: string | null; thumbnailUrl: string | null },
): Promise<void> {
  await db
    .updateTable("stream_views")
    .set({
      state: "upcoming",
      release_at: o.releaseAt,
      title: o.title,
      thumbnail_url: o.thumbnailUrl,
    })
    .where("id", "=", viewId)
    .execute();
}
