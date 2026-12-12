import type {
  NewStreamChannel,
  StreamChannel,
  StreamChannelEdit,
  VodUnderWay,
} from "@uroboros/contract";
import { sql, type Kysely, type Transaction } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import type { ChannelLiveStateColumn } from "../db/streamsSchema.ts";
import { type FoundChannel, keysOf } from "./identity.ts";

/** A person's saved stream channels (docs/streams.md#channels). */

type Db = Kysely<Database> | Transaction<Database>;

/** The person's saved channel that `channel` is, by any key either goes by; null when none. */
export async function savedChannelId(
  db: Db,
  userId: string,
  channel: Pick<FoundChannel, "key" | "aliases">,
): Promise<string | null> {
  const keys = keysOf(channel);
  const row = await db
    .selectFrom("stream_channels")
    .select("id")
    .where("user_id", "=", userId)
    .where((eb) => eb.or([eb("channel_key", "in", keys), sql<boolean>`aliases && ${keys}::text[]`]))
    .executeTakeFirst();
  return row?.id ?? null;
}

/**
 * A channel's first background check: somewhere in its first interval, so channels saved together
 * (or a list imported at once) don't reach their sites together. None when it isn't checked.
 */
const firstCheck = (minutes: number | null) =>
  minutes === null ? null : sql<Date>`now() + make_interval(secs => ${minutes * 60} * random())`;

/** What its check saw as it was saved: told of a broadcast already, if one was live. */
export interface SavedLive {
  state: ChannelLiveStateColumn;
  videoId?: string | null;
  title?: string | null;
  thumbnailUrl?: string | null;
  releaseAt?: Date | null;
}

/** Saves the channel a check found under the person's name for it; 409 if they have it already. */
export async function saveChannel(
  db: Kysely<Database>,
  userId: string,
  found: FoundChannel,
  o: Omit<NewStreamChannel, "checkId"> & { live: SavedLive },
): Promise<string> {
  return db.transaction().execute(async (tx) => {
    if ((await savedChannelId(tx, userId, found)) !== null) {
      throw new ApiError("conflict", "you saved this channel already");
    }
    const live = o.live.state === "live";
    const { id } = await tx
      .insertInto("stream_channels")
      .values({
        user_id: userId,
        channel_key: found.key,
        aliases: found.aliases,
        site: found.site,
        name: o.name,
        live_url: found.liveUrl,
        check_minutes: o.checkMinutes,
        notify: o.notify,
        next_check_at: firstCheck(o.checkMinutes),
        live_state: o.live.state,
        live_video_id: o.live.videoId ?? null,
        // Its person is watching it now: no notice for this broadcast.
        notified_video_id: live ? (o.live.videoId ?? null) : null,
        live_title: o.live.title ?? null,
        live_thumbnail_url: o.live.thumbnailUrl ?? null,
        live_since: live ? sql<Date>`now()` : null,
        release_at: o.live.releaseAt ?? null,
        last_checked_at: sql<Date>`now()`,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return id;
  });
}

/** The person's channel; 404 for anyone else's. */
export async function ownChannel(db: Kysely<Database>, userId: string, id: string) {
  const row = await db
    .selectFrom("stream_channels")
    .selectAll()
    .where("id", "=", id)
    .where("user_id", "=", userId)
    .executeTakeFirst();
  if (row === undefined) throw new ApiError("not_found", "no such channel");
  return row;
}
export type ChannelRow = Awaited<ReturnType<typeof ownChannel>>;

/** The person's channels: those live first, then by name. */
export async function listChannels(db: Kysely<Database>, userId: string): Promise<ChannelRow[]> {
  return db
    .selectFrom("stream_channels")
    .selectAll()
    .where("user_id", "=", userId)
    .orderBy(sql`live_state = 'live'`, "desc")
    .orderBy(sql`lower(name)`)
    .execute();
}

/** Changes what the person gave; a new rate starts again somewhere in its first interval. */
export async function editChannel(
  db: Kysely<Database>,
  userId: string,
  id: string,
  edit: StreamChannelEdit,
): Promise<ChannelRow> {
  await ownChannel(db, userId, id);
  const rate =
    edit.checkMinutes === undefined
      ? {}
      : { check_minutes: edit.checkMinutes, next_check_at: firstCheck(edit.checkMinutes) };
  await db
    .updateTable("stream_channels")
    .set({
      ...(edit.name === undefined ? {} : { name: edit.name }),
      ...(edit.notify === undefined ? {} : { notify: edit.notify }),
      ...(edit.showInLibrary === undefined ? {} : { show_in_library: edit.showInLibrary }),
      ...rate,
    })
    .where("id", "=", id)
    .execute();
  return ownChannel(db, userId, id);
}

export async function deleteChannel(db: Kysely<Database>, userId: string, id: string) {
  await ownChannel(db, userId, id);
  await db.deleteFrom("stream_channels").where("id", "=", id).execute();
}

const iso = (d: Date | null) => d?.toISOString() ?? null;

/** The app's address for the channel's copy of its live thumbnail: a new one for each new image. */
function thumbnailUrl(row: ChannelRow): string | null {
  if (row.live_thumbnail_key === null || row.live_thumbnail_at === null) return null;
  return `/api/stream-channels/${row.id}/thumbnail?v=${String(row.live_thumbnail_at.getTime())}`;
}

/** A channel as the api gives it, with whether its person's download of its broadcast is under way. */
export function toStreamChannel(row: ChannelRow, vod: VodUnderWay | null): StreamChannel {
  return {
    id: row.id,
    name: row.name,
    site: row.site,
    liveUrl: row.live_url,
    checkMinutes: row.check_minutes,
    notify: row.notify,
    showInLibrary: row.show_in_library,
    live: {
      state: row.live_state,
      title: row.live_title,
      thumbnailUrl: thumbnailUrl(row),
      since: iso(row.live_since),
      releaseAt: iso(row.release_at),
      checkedAt: iso(row.last_checked_at),
    },
    vod,
    failures: row.failures,
    error: row.last_error_message,
    createdAt: row.created_at.toISOString(),
  };
}
