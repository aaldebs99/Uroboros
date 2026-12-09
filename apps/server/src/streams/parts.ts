import { sql, type Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import type { StreamMode } from "../db/streamsSchema.ts";
import { PIECE_PARTS } from "./evict.ts";
import {
  APPLE_MIN_HOLD_BACK,
  APPLE_UNKNOWN_HOLD_BACK,
  endsItsPart,
  holdBackFor,
  type ListedPiece,
  type ListedSegment,
} from "./playlist.ts";

/**
 * A stream's stored parts (docs/streams.md), read back for its playlists and its page: a live
 * stream's replay window (every part not dropped), or a video on demand's current period.
 */

/** Seconds to the microsecond: sums of floats come out without their noise. */
const micro = (s: number): number => Math.round(s * 1e6) / 1e6;

/**
 * The period of the newest part kept: what plays now. A jump's period takes over with its first
 * part, so until that is stored the period it left goes on playing.
 */
async function playingPeriod(db: Kysely<Database>, streamId: string) {
  return db
    .selectFrom("stream_segments as g")
    .innerJoin("stream_periods as p", (j) =>
      j.onRef("p.stream_id", "=", "g.stream_id").onRef("p.period", "=", "g.period"),
    )
    .select(["p.period", "p.start_s", "p.init_period", "p.wanted_s"])
    .where("g.stream_id", "=", streamId)
    .where("g.evicted_at", "is", null)
    .orderBy("g.n", "desc")
    .limit(1)
    .executeTakeFirst();
}

/**
 * Where a period plays from on the video's timeline: a jump's spot, whose audio starts there while
 * its video starts at the keyframe before (its `start_s`), else its first part's start.
 */
const playsFrom = (p: { start_s: number; wanted_s: number | null }) =>
  Math.max(p.start_s, p.wanted_s ?? p.start_s);

export interface PlaylistParts {
  /** The period whose init every listed part uses. */
  initPeriod: number;
  /** Where its playback starts, in seconds past its first part (a video on demand's period). */
  startS: number;
  segments: ListedSegment[];
  /**
   * When each listed part began on the wall clock (EXT-X-PROGRAM-DATE-TIME): when the first period
   * under this init opened, plus how far into the timeline the part starts. Restarts under one init
   * carry the timeline on, so it moves on with the parts and stays the same across reloads.
   */
  programDateTime: (n: number) => Date;
}

/** When the first period under `initPeriod` opened, and where on the timeline it starts. */
async function initAnchor(db: Kysely<Database>, streamId: string, initPeriod: number) {
  return db
    .selectFrom("stream_periods")
    .select(["created_at", "start_s"])
    .where("stream_id", "=", streamId)
    .where("init_period", "=", initPeriod)
    .orderBy("period")
    .limit(1)
    .executeTakeFirstOrThrow();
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
  const newest = await playingPeriod(db, streamId);
  if (newest === undefined) return null;
  const rows = await db
    .selectFrom("stream_segments as g")
    .innerJoin("stream_periods as p", (j) =>
      j.onRef("p.stream_id", "=", "g.stream_id").onRef("p.period", "=", "g.period"),
    )
    .select(["g.n", "g.duration_s", "g.start_s"])
    .where("g.stream_id", "=", streamId)
    .where("g.evicted_at", "is", null)
    .$if(mode === "on_demand", (q) => q.where("g.period", "=", newest.period))
    .$if(mode === "live", (q) => q.where("p.init_period", "=", newest.init_period))
    .orderBy("g.n")
    .execute();
  const anchor = await initAnchor(db, streamId, newest.init_period);
  const starts = new Map(rows.map((r) => [r.n, r.start_s]));
  return {
    initPeriod: newest.init_period,
    startS: micro(playsFrom(newest) - newest.start_s),
    segments: rows.map((r) => ({ n: r.n, duration: r.duration_s })),
    programDateTime: (n) =>
      new Date(
        anchor.created_at.getTime() +
          Math.round(((starts.get(n) ?? anchor.start_s) - anchor.start_s) * 1000),
      ),
  };
}

/** How many of a stream's newest pieces say how far behind them it is played (`holdBackFor`). */
const HOLD_BACK_PIECES = 30;

/**
 * How far behind its newest piece a live stream is played at low latency, from when its newest
 * pieces were stored (`holdBackFor`): for Apple's player (`apple`) at least three part targets,
 * and 6 s until the bursts say.
 */
export async function holdBackOf(
  db: Kysely<Database>,
  streamId: string,
  { apple = false }: { apple?: boolean } = {},
): Promise<number> {
  const newest = await db
    .selectFrom("stream_partials")
    .select("stored_at")
    .where("stream_id", "=", streamId)
    .orderBy("n", "desc")
    .orderBy("p", "desc")
    .limit(HOLD_BACK_PIECES)
    .execute();
  return holdBackFor(
    newest.map((r) => r.stored_at),
    apple ? { minimum: APPLE_MIN_HOLD_BACK, unknown: APPLE_UNKNOWN_HOLD_BACK } : {},
  );
}

/**
 * The pieces a live stream's low-latency playlist lists: those of its last `PIECE_PARTS` parts and
 * of the part being filled after them, unless that part opened a period under another init (a
 * restart whose bytes changed), which this playlist can't name; how far behind them it is
 * played (`holdBack` when its playback fixed one, else `holdBackOf`); and the piece expected
 * next, which it hints.
 */
export async function playlistPieces(
  db: Kysely<Database>,
  streamId: string,
  parts: PlaylistParts,
  { apple = false, holdBack }: { apple?: boolean; holdBack?: number | undefined } = {},
): Promise<{
  pieces: ListedPiece[];
  holdBack: number;
  preloadHint: { n: number; p: number } | null;
}> {
  const { pieces, filling } = await listedPieces(db, streamId, parts);
  return {
    pieces,
    holdBack: holdBack ?? (await holdBackOf(db, streamId, { apple })),
    preloadHint: filling,
  };
}

/**
 * The pieces to list, and the next of the part being filled: the next part's first after a short
 * piece, which ends its part (the pull stores it a moment before it finishes the part, so a
 * playlist can list it with its part not yet finished); none where that part opened under another
 * init, whose init this playlist can't name.
 */
async function listedPieces(
  db: Kysely<Database>,
  streamId: string,
  parts: PlaylistParts,
): Promise<{ pieces: ListedPiece[]; filling: { n: number; p: number } | null }> {
  const last = parts.segments.at(-1);
  if (last === undefined) return { pieces: [], filling: null };
  const from = parts.segments[Math.max(0, parts.segments.length - PIECE_PARTS)]?.n ?? last.n;
  const latest = await db
    .selectFrom("stream_periods")
    .select(["first_n", "init_period"])
    .where("stream_id", "=", streamId)
    .orderBy("period", "desc")
    .limit(1)
    .executeTakeFirst();
  const otherInit =
    latest !== undefined && latest.first_n > last.n && latest.init_period !== parts.initPeriod;
  const rows = await db
    .selectFrom("stream_partials")
    .select(["n", "p", "duration_s", "independent"])
    .where("stream_id", "=", streamId)
    .where("n", ">=", from)
    .where("n", "<=", otherInit ? last.n : last.n + 1)
    .orderBy("n")
    .orderBy("p")
    .execute();
  const pieces = rows.map((r) => ({
    n: r.n,
    p: r.p,
    duration: r.duration_s,
    independent: r.independent,
  }));
  const next = last.n + 1;
  const newest = pieces.filter((x) => x.n === next).at(-1);
  const hinted =
    newest === undefined
      ? { n: next, p: 0 }
      : endsItsPart(newest)
        ? { n: next + 1, p: 0 }
        : { n: next, p: newest.p + 1 };
  return { pieces, filling: otherInit ? null : hinted };
}

/**
 * Where a view's stream has got to: its current period and what is pulled and kept. A jump's
 * period plays from the spot asked for: its video starts at the keyframe before it, its audio
 * there, so what comes before has no sound and counts as not pulled.
 */
export async function streamProgress(db: Kysely<Database>, streamId: string, mode: StreamMode) {
  const latest = mode === "on_demand" ? await playingPeriod(db, streamId) : undefined;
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
  const wanted = latest?.wanted_s ?? null;
  return {
    period:
      latest === undefined
        ? null
        : {
            n: latest.period,
            startS: latest.start_s,
            fromS: playsFrom(latest),
          },
    pulled:
      span.start === null || span.end === null
        ? null
        : {
            startS: micro(
              wanted === null ? span.start : Math.min(Math.max(span.start, wanted), span.end),
            ),
            endS: micro(span.end),
          },
  };
}
