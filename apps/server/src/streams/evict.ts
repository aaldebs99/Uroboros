import { sql, type Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import type { MediaStore } from "../storage/index.ts";
import { initKey, partialKey, segmentKey } from "./keys.ts";

/**
 * A stream's dropped parts (docs/streams.md): a live stream's replay window is a size, so its
 * oldest parts go once it is over; a video on demand drops its earlier periods after a jump. A
 * dropped part is marked first and deleted a minute later, once no player still holds a playlist
 * naming it.
 */

/** Parts a live window always keeps, however small its limit: a player needs a few to play. */
export const MIN_KEPT = 3;

/** Marks the oldest parts dropped while the window is over `limitBytes`, the newest kept. */
export async function markOverLimit(
  db: Kysely<Database>,
  streamId: string,
  limitBytes: number,
): Promise<void> {
  await sql`
    UPDATE stream_segments SET evicted_at = now()
    WHERE stream_id = ${streamId} AND n IN (
      SELECT n FROM (
        SELECT n,
          sum(size_bytes) OVER (ORDER BY n DESC) AS newer,
          row_number() OVER (ORDER BY n DESC) AS place
        FROM stream_segments
        WHERE stream_id = ${streamId} AND evicted_at IS NULL
      ) w
      WHERE w.newer > ${limitBytes} AND w.place > ${MIN_KEPT}
    )`.execute(db);
}

/** Marks every part of the periods before `period` dropped: a jump left them behind. */
export async function dropPeriodsBefore(
  db: Kysely<Database>,
  streamId: string,
  period: number,
): Promise<void> {
  await db
    .updateTable("stream_segments")
    .set({ evicted_at: sql<Date>`now()` })
    .where("stream_id", "=", streamId)
    .where("period", "<", period)
    .where("evicted_at", "is", null)
    .execute();
}

/** Deletes `key`, or trashes it for the reaper when the store won't. */
async function remove(db: Kysely<Database>, store: MediaStore, key: string): Promise<void> {
  try {
    await store.delete(key);
  } catch {
    await db
      .insertInto("storage_trash")
      .values({ key })
      .onConflict((oc) => oc.column("key").doNothing())
      .execute();
  }
}

/** The inits no part left uses, apart from the newest period's (its next parts will). */
async function unusedInits(db: Kysely<Database>, streamId: string): Promise<number[]> {
  const rows = await sql<{ init_period: number }>`
    SELECT DISTINCT p.init_period FROM stream_periods p
    WHERE p.stream_id = ${streamId}
      AND p.init_period <> (
        SELECT init_period FROM stream_periods WHERE stream_id = ${streamId}
        ORDER BY period DESC LIMIT 1
      )
      AND NOT EXISTS (
        SELECT 1 FROM stream_periods q
        JOIN stream_segments g ON g.stream_id = q.stream_id AND g.period = q.period
        WHERE q.stream_id = p.stream_id AND q.init_period = p.init_period
      )`.execute(db);
  return rows.rows.map((r) => r.init_period);
}

/** How many finished parts back a low-latency playlist still lists pieces of (its last 3 targets). */
export const PIECE_PARTS = 3;

/** Deletes pieces' files (trashed if the store won't) and rows. */
async function dropPieces(
  db: Kysely<Database>,
  store: MediaStore,
  streamId: string,
  pieces: readonly { n: number; p: number }[],
): Promise<void> {
  for (const { n, p } of pieces) await remove(db, store, partialKey(streamId, n, p));
  for (const n of new Set(pieces.map((x) => x.n))) {
    await db
      .deleteFrom("stream_partials")
      .where("stream_id", "=", streamId)
      .where("n", "=", n)
      .where(
        "p",
        "in",
        pieces.filter((x) => x.n === n).map((x) => x.p),
      )
      .execute();
  }
}

/**
 * Deletes a live stream's pieces a playlist no longer lists, more than `graceMs` after they were
 * stored (a player a little behind may still ask for one): those of parts more than
 * `PIECE_PARTS` behind the newest finished one.
 */
export async function sweepPieces(
  db: Kysely<Database>,
  store: MediaStore,
  streamId: string,
  graceMs: number,
): Promise<void> {
  const newest = await db
    .selectFrom("stream_segments")
    .select(sql<number | null>`max(n)`.as("n"))
    .where("stream_id", "=", streamId)
    .executeTakeFirstOrThrow();
  if (newest.n === null) return;
  const due = await db
    .selectFrom("stream_partials")
    .select(["n", "p"])
    .where("stream_id", "=", streamId)
    .where("n", "<=", newest.n - PIECE_PARTS)
    .where("stored_at", "<", sql<Date>`now() - make_interval(secs => ${graceMs / 1000})`)
    .execute();
  if (due.length > 0) await dropPieces(db, store, streamId, due);
}

/**
 * Drops the pieces of parts from `n` on, which no finished part followed: a broken run's, whose
 * last part the next run fills again under the same number.
 */
export async function dropUnfinishedPieces(
  db: Kysely<Database>,
  store: MediaStore,
  streamId: string,
  n: number,
): Promise<void> {
  const left = await db
    .selectFrom("stream_partials")
    .select(["n", "p"])
    .where("stream_id", "=", streamId)
    .where("n", ">=", n)
    .execute();
  if (left.length > 0) await dropPieces(db, store, streamId, left);
}

/**
 * Deletes the parts dropped more than `graceMs` ago, files and rows, and then the inits no part
 * left uses.
 */
export async function sweepEvicted(
  db: Kysely<Database>,
  store: MediaStore,
  streamId: string,
  graceMs: number,
): Promise<void> {
  const due = await db
    .selectFrom("stream_segments")
    .select("n")
    .where("stream_id", "=", streamId)
    .where("evicted_at", "<", sql<Date>`now() - make_interval(secs => ${graceMs / 1000})`)
    .execute();
  if (due.length === 0) return;
  for (const { n } of due) await remove(db, store, segmentKey(streamId, n));
  await db
    .deleteFrom("stream_segments")
    .where("stream_id", "=", streamId)
    .where(
      "n",
      "in",
      due.map((d) => d.n),
    )
    .execute();
  for (const period of await unusedInits(db, streamId)) {
    await remove(db, store, initKey(streamId, period));
  }
}
