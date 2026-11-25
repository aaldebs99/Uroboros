import { sql, type Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import type { StreamMode } from "../db/streamsSchema.ts";
import type { ListedSegment } from "./playlist.ts";

/**
 * A stream's stored parts (docs/streams.md), read back for its playlists and its page: a live
 * stream's replay window (every part not dropped), or a video on demand's current period.
 */

/** Seconds to the microsecond: sums of floats come out without their noise. */
const micro = (s: number): number => Math.round(s * 1e6) / 1e6;

/** The newest period: a video on demand's jump starts a new one, and its playlist lists only it. */
async function latestPeriod(db: Kysely<Database>, streamId: string) {
  return db
    .selectFrom("stream_periods")
    .select(["period", "start_s", "init_period"])
    .where("stream_id", "=", streamId)
    .orderBy("period", "desc")
    .limit(1)
    .executeTakeFirst();
}

export interface PlaylistParts {
  /** The period whose init every listed part uses. */
  initPeriod: number;
  segments: ListedSegment[];
}

/**
 * What a stream's playlist lists, or null before its first part. Video.js's HLS engine takes one
 * init per playlist, so a live window that spans an init change lists from the newest one on.
 */
export async function playlistParts(
  db: Kysely<Database>,
  streamId: string,
  mode: StreamMode,
): Promise<PlaylistParts | null> {
  const newest = await db
    .selectFrom("stream_segments as g")
    .innerJoin("stream_periods as p", (j) =>
      j.onRef("p.stream_id", "=", "g.stream_id").onRef("p.period", "=", "g.period"),
    )
    .select(["p.init_period", "p.period"])
    .where("g.stream_id", "=", streamId)
    .where("g.evicted_at", "is", null)
    .orderBy("g.n", "desc")
    .limit(1)
    .executeTakeFirst();
  if (newest === undefined) return null;
  const rows = await db
    .selectFrom("stream_segments as g")
    .innerJoin("stream_periods as p", (j) =>
      j.onRef("p.stream_id", "=", "g.stream_id").onRef("p.period", "=", "g.period"),
    )
    .select(["g.n", "g.duration_s"])
    .where("g.stream_id", "=", streamId)
    .where("g.evicted_at", "is", null)
    .$if(mode === "on_demand", (q) => q.where("g.period", "=", newest.period))
    .$if(mode === "live", (q) => q.where("p.init_period", "=", newest.init_period))
    .orderBy("g.n")
    .execute();
  return {
    initPeriod: newest.init_period,
    segments: rows.map((r) => ({ n: r.n, duration: r.duration_s })),
  };
}

/** Where a view's stream has got to: its current period and what is pulled and kept. */
export async function streamProgress(db: Kysely<Database>, streamId: string, mode: StreamMode) {
  const latest = mode === "on_demand" ? await latestPeriod(db, streamId) : undefined;
  const span = await db
    .selectFrom("stream_segments")
    .select([
      sql<number | null>`min(start_s)`.as("start"),
      sql<number | null>`max(start_s + duration_s)`.as("end"),
    ])
    .where("stream_id", "=", streamId)
    .where("evicted_at", "is", null)
    .$if(latest !== undefined, (q) => q.where("period", "=", latest?.period ?? -1))
    .executeTakeFirstOrThrow();
  return {
    period: latest === undefined ? null : { n: latest.period, startS: latest.start_s },
    pulled:
      span.start === null || span.end === null
        ? null
        : { startS: micro(span.start), endS: micro(span.end) },
  };
}
