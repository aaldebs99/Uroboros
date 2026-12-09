import type { Context } from "hono";
import { sql } from "kysely";
import { ApiError } from "../api/errors.ts";
import { waitForStored } from "./bus.ts";
import type { StreamContext } from "./context.ts";
import { initKey, partialKey, segmentKey } from "./keys.ts";
import type { StreamPlan } from "./plan.ts";
import { PART_HOLD_BACK } from "./playlist.ts";

/**
 * A stream's files as its playlists name them (docs/streams.md): its inits, parts and pieces,
 * a piece not stored yet held for as a held playlist is.
 */

/** A stream's id is in every URL and a part is never written twice, so its files never change. */
const IMMUTABLE = "private, max-age=31536000, immutable";
const FILE = /^(?:init-(\d{1,6})\.mp4|seg-(\d{1,7})\.m4s|part-(\d{1,7})\.(\d{1,4})\.m4s)$/;

/** The newest part a piece is stored of, and the newest part finished; null for none. */
export async function newestParts(ctx: StreamContext, streamId: string) {
  const piece = await ctx.db
    .selectFrom("stream_partials")
    .select(sql<number | null>`max(n)`.as("n"))
    .where("stream_id", "=", streamId)
    .executeTakeFirstOrThrow();
  const finished = await ctx.db
    .selectFrom("stream_segments")
    .select(sql<number | null>`max(n)`.as("n"))
    .where("stream_id", "=", streamId)
    .executeTakeFirstOrThrow();
  return { piece: piece.n, finished: finished.n };
}

/**
 * A live stream's piece not stored yet (docs/streams.md "Low latency"): one of the part being
 * filled, or of the next, may be one a playlist hinted (EXT-X-PRELOAD-HINT), which Apple's player
 * asks for ahead. Its request is held until the piece is stored, at most as long as a held
 * playlist's; true if it came. Any other piece is missing at once.
 */
async function awaitPiece(
  ctx: StreamContext,
  c: Context,
  streamId: string,
  at: { n: number; p: number },
): Promise<boolean> {
  const newest = await newestParts(ctx, streamId);
  const filling = (newest.finished ?? -1) + 1;
  if (at.n < filling || at.n > filling + 1) return false;
  return waitForStored({
    db: ctx.db,
    bus: ctx.bus,
    streamId,
    msn: at.n,
    part: at.p,
    timeoutMs: ctx.holdMs ?? PART_HOLD_BACK * 1000,
    signal: c.req.raw.signal,
  });
}

/** Whether a piece's row says it is stored: its file is renamed into place before the row. */
async function pieceStored(ctx: StreamContext, streamId: string, at: { n: number; p: number }) {
  const row = await ctx.db
    .selectFrom("stream_partials")
    .select("p")
    .where("stream_id", "=", streamId)
    .where("n", "=", at.n)
    .where("p", "=", at.p)
    .executeTakeFirst();
  return row !== undefined;
}

/**
 * Whether a piece is stored, from its row alone, held for when it is one a playlist may have
 * hinted (`awaitPiece`). Never from its file: over a shared filesystem another replica's client
 * remembers a name it looked for and missed (NFS's negative lookup cache, for up to a minute), so
 * a file looked for before the pull stored it would stay missing there after it was.
 */
async function pieceThere(
  ctx: StreamContext,
  c: Context,
  streamId: string,
  at: { n: number; p: number },
  live: boolean,
): Promise<boolean> {
  if (await pieceStored(ctx, streamId, at)) return true;
  if (!live || !(await awaitPiece(ctx, c, streamId, at))) return false;
  // What came may be a later piece or part: this one never did when its part ended without it.
  return pieceStored(ctx, streamId, at);
}

/** The stored key of a file the playlist names: an init, a part or a piece. */
function fileKey(
  streamId: string,
  m: RegExpExecArray,
  piece: { n: number; p: number } | null,
): string {
  if (m[1] !== undefined) return initKey(streamId, Number(m[1]));
  if (m[2] !== undefined) return segmentKey(streamId, Number(m[2]));
  return partialKey(streamId, piece?.n ?? 0, piece?.p ?? 0);
}

/** One of a stream's files, as its playlists name it: `init-P.mp4`, `seg-N.m4s` or `part-N.P.m4s`. */
export async function serveFile(
  ctx: StreamContext,
  c: Context,
  watched: { streamId: string; plan: StreamPlan; live: boolean },
) {
  const { streamId, plan } = watched;
  const m = FILE.exec(c.req.param("file") ?? "");
  if (m === null) throw new ApiError("not_found", "no such file");
  const piece = m[3] === undefined ? null : { n: Number(m[3]), p: Number(m[4]) };
  if (piece !== null && !(await pieceThere(ctx, c, streamId, piece, watched.live))) {
    throw new ApiError("not_found", "no such file");
  }
  const key = fileKey(streamId, m, piece);
  const stat = await ctx.store.stat(key);
  if (stat === null) throw new ApiError("not_found", "no such file");
  const opened = await ctx.store.open(key);
  return c.body(opened.body, 200, {
    "content-type": plan.hasVideo ? "video/mp4" : "audio/mp4",
    "content-length": String(stat.size),
    "cache-control": IMMUTABLE,
  });
}
