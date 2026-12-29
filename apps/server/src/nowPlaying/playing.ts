import type { NowPlaying, PlayingClaimBody, PlayingPlaceBody } from "@uroboros/contract";
import { sql, type Kysely } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import { thumbnailUrl } from "../library/thumbnailUrl.ts";
import { visibleEntry } from "../sharing/access.ts";
import { ownView } from "../streams/views.ts";

/**
 * What a person is playing, which their other devices offer to go on with (docs/library.md "Mini
 * player"): one row each, the last playback to start on any device. Starting makes a new claim;
 * reports and closing name the claim, so a device another took over from changes nothing.
 */

type Db = Kysely<Database>;

/** How long it is offered after the last report: a broadcast is over sooner than a video is stale. */
export const OFFERED_HOURS = { video: 7 * 24, live: 12 };

const tell = (db: Db, userId: string) => publishDownloadEvent(db, { kind: "nowPlaying", userId });

/** The row's columns for what plays: an entry the person may see, or their linked stream's link. */
async function sourceColumns(db: Db, userId: string, source: PlayingClaimBody["source"]) {
  if (source.kind === "item") {
    await visibleEntry(db, { userId }, source.entryId);
    return {
      entry_id: source.entryId,
      stream_url: null,
      stream_mode: null,
      stream_title: null,
      stream_thumbnail_url: null,
    };
  }
  const view = await ownView(db, userId, source.viewId);
  if (view.mode === null) throw new ApiError("conflict", "the stream is not playing");
  return {
    entry_id: null,
    stream_url: view.url,
    stream_mode: view.mode,
    stream_title: view.stream_title ?? view.title,
    stream_thumbnail_url: view.stream_thumbnail ?? view.thumbnail_url,
  };
}

/** Playback started: the person's other devices offer this one now. Returns the claim. */
export async function claimPlaying(db: Db, userId: string, body: PlayingClaimBody) {
  const source = await sourceColumns(db, userId, body.source);
  const columns = {
    ...source,
    id: sql<string>`gen_random_uuid()`,
    device_id: body.deviceId,
    position_s: body.position,
    duration_s: body.duration,
    updated_at: sql<Date>`now()`,
  };
  const { id } = await db
    .insertInto("now_playing")
    .values({ user_id: userId, ...columns })
    .onConflict((oc) => oc.column("user_id").doUpdateSet(columns))
    .returning("id")
    .executeTakeFirstOrThrow();
  await tell(db, userId);
  return id;
}

const goneClaim = () => new ApiError("not_found", "something else is playing now, or nothing");

/** Where the claim's playback is. Only a pause tells the other devices: they ask as they resume. */
export async function placePlaying(
  db: Db,
  userId: string,
  id: string,
  body: PlayingPlaceBody,
): Promise<void> {
  const done = await db
    .updateTable("now_playing")
    .set({
      position_s: body.position,
      duration_s: body.duration,
      updated_at: sql<Date>`now()`,
    })
    .where("user_id", "=", userId)
    .where("id", "=", id)
    .executeTakeFirst();
  if (done.numUpdatedRows === 0n) throw goneClaim();
  if (body.paused === true) await tell(db, userId);
}

/** Closed, or played to its end: no device offers it any more. */
export async function clearPlaying(db: Db, userId: string, id: string): Promise<void> {
  const done = await db
    .deleteFrom("now_playing")
    .where("user_id", "=", userId)
    .where("id", "=", id)
    .executeTakeFirst();
  if (done.numDeletedRows === 0n) throw goneClaim();
  await tell(db, userId);
}

/** Forgets whatever the person plays (`mediaId`: only if it is that video, by any entry of it). */
export async function forgetPlaying(db: Db, userId: string, mediaId?: string): Promise<void> {
  let gone = db.deleteFrom("now_playing").where("user_id", "=", userId);
  if (mediaId !== undefined) {
    gone = gone.where("entry_id", "in", (eb) =>
      eb.selectFrom("library_entries").select("id").where("media_id", "=", mediaId),
    );
  }
  const done = await gone.executeTakeFirst();
  if (done.numDeletedRows > 0n) await tell(db, userId);
}

/** What the person may go on with; null for nothing, one too old, or an entry they no longer see. */
export async function nowPlaying(db: Db, userId: string): Promise<NowPlaying | null> {
  const row = await db
    .selectFrom("now_playing")
    .selectAll()
    .where("user_id", "=", userId)
    .where(
      sql<boolean>`updated_at > now() - make_interval(hours =>
        CASE WHEN stream_mode = 'live' THEN ${OFFERED_HOURS.live}::int ELSE ${OFFERED_HOURS.video}::int END)`,
    )
    .executeTakeFirst();
  if (row === undefined) return null;
  const at = {
    id: row.id,
    deviceId: row.device_id,
    position: row.position_s,
    duration: row.duration_s,
  };
  if (row.entry_id === null) {
    const url = row.stream_url ?? "";
    return {
      ...at,
      source: { kind: "stream", url, live: row.stream_mode === "live" },
      title: row.stream_title ?? url,
      thumbnailUrl: row.stream_thumbnail_url,
    };
  }
  const entry = await visibleEntry(db, { userId }, row.entry_id).catch((err: unknown) => {
    if (err instanceof ApiError && err.code === "not_found") return null;
    throw err;
  });
  if (entry === null) return null;
  return {
    ...at,
    source: { kind: "item", entryId: row.entry_id },
    title: entry.title ?? entry.video_id,
    thumbnailUrl: thumbnailUrl(`/api/library/${row.entry_id}/thumbnail`, entry.thumbnail_key),
  };
}
