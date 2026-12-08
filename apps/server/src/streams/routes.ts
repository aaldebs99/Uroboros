import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ApiErrorBody,
  StreamJump,
  StreamRequest,
  StreamSwitch,
  StreamView,
} from "@uroboros/contract";
import { sql } from "kysely";
import type { Context } from "hono";
import { ApiError } from "../api/errors.ts";
import { currentPrincipal } from "../api/principal.ts";
import { masterPlaylist } from "../transcode/hls.ts";
import { need, present, type StreamContext } from "./context.ts";
import { waitForStored } from "./bus.ts";
import { initKey, partialKey, segmentKey } from "./keys.ts";
import { type PlaylistParts, playlistParts, playlistPieces } from "./parts.ts";
import type { StreamPlan } from "./plan.ts";
import { eventPlaylist, livePlaylist, PART_HOLD_BACK } from "./playlist.ts";
import { startView } from "./start.ts";
import { jumpTo, settleSwitch, switchQuality } from "./switch.ts";
import { leaveView, ownView, touchView } from "./views.ts";

export type { StreamContext } from "./context.ts";

/**
 * Streams (docs/streams.md): start one, follow it, leave it, jump it, switch its quality, and play
 * its parts.
 */

const json = <S extends z.ZodType>(schema: S, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const text = (description: string, type: string) => ({
  description,
  content: { [type]: { schema: z.string() } },
});
const error = (description: string) => json(ApiErrorBody, description);
const idParams = z.object({ id: z.uuid().openapi({ param: { name: "id", in: "path" } }) });
const M3U8 = "application/vnd.apple.mpegurl";
/** A stream's id is in every URL and a part is never written twice, so its files never change. */
const IMMUTABLE = "private, max-age=31536000, immutable";
const FILE = /^(?:init-(\d{1,6})\.mp4|seg-(\d{1,7})\.m4s|part-(\d{1,7})\.(\d{1,4})\.m4s)$/;
/** States whose stream can still be watched (and jumped, on demand). */
const WATCHABLE = new Set(["queued", "starting", "running", "ended"]);

/** A live stream's low latency, asked for: its pieces listed, a held request until the next. */
const latency = z
  .enum(["low"])
  .optional()
  .openapi({
    param: { name: "latency", in: "query" },
    description: "low: a live stream's low-latency playlist, its pieces listed as they come",
  });
/** Apple's own player (Safari, iPhones): its low-latency playlist plays at least 3 s behind. */
const player = z
  .enum(["native"])
  .optional()
  .openapi({
    param: { name: "player", in: "query" },
    description:
      "native: Apple's own player, whose low-latency playlist plays at least three part targets behind",
  });
const hls = (name: string, description: string) =>
  z.coerce
    .number()
    .int()
    .min(0)
    .max(10_000_000)
    .optional()
    .openapi({ param: { name, in: "query" }, description });
const masterQuery = z.object({ latency, player });
const mediaQuery = z.object({
  latency,
  player,
  _HLS_msn: hls("_HLS_msn", "At low latency: hold the request until this part is stored"),
  _HLS_part: hls("_HLS_part", "At low latency: hold it until this piece of that part is"),
});

const routes = {
  create: createRoute({
    method: "post",
    path: "/api/streams",
    tags: ["streams"],
    summary: "Stream a link: probed, then pulled while the caller watches, live or on demand",
    request: { body: { content: { "application/json": { schema: StreamRequest } } } },
    responses: {
      201: json(StreamView, "The stream, probing"),
      429: error("The caller already watches as many streams as they may at once"),
    },
  }),
  view: createRoute({
    method: "get",
    path: "/api/streams/{id}",
    tags: ["streams"],
    summary: "A stream's state; asking keeps it watched",
    request: { params: idParams },
    responses: { 200: json(StreamView, "The stream"), 404: error("Not the caller's") },
  }),
  leave: createRoute({
    method: "delete",
    path: "/api/streams/{id}",
    tags: ["streams"],
    summary: "Leave a stream: its pull stops once nobody watches it",
    request: { params: idParams },
    responses: { 204: { description: "Left" }, 404: error("Not the caller's") },
  }),
  jump: createRoute({
    method: "post",
    path: "/api/streams/{id}/jump",
    tags: ["streams"],
    summary: "Jump a video on demand: its pull starts a new period there",
    request: {
      params: idParams,
      body: { content: { "application/json": { schema: StreamJump } } },
    },
    responses: {
      202: json(StreamView, "The stream, its pull moving"),
      404: error("Not the caller's"),
      409: error("Not a video on demand being streamed"),
    },
  }),
  quality: createRoute({
    method: "post",
    path: "/api/streams/{id}/quality",
    tags: ["streams"],
    summary:
      "Switch a stream's quality: a video on demand goes on where it plays, a live stream moves to the pull at that height",
    request: {
      params: idParams,
      body: { content: { "application/json": { schema: StreamSwitch } } },
    },
    responses: {
      202: json(StreamView, "The stream, switching"),
      400: error("A video on demand's switch without where it plays"),
      404: error("Not the caller's"),
      409: error("Not playing, a broadcast that ended, or a quality it doesn't offer"),
    },
  }),
  master: createRoute({
    method: "get",
    path: "/api/streams/{id}/master.m3u8",
    tags: ["streams"],
    summary: "The stream's multivariant HLS playlist",
    request: { params: idParams, query: masterQuery },
    responses: {
      200: text("The playlist", M3U8),
      404: error("Not the caller's"),
      409: error("No part stored yet"),
    },
  }),
  media: createRoute({
    method: "get",
    path: "/api/streams/{id}/index.m3u8",
    tags: ["streams"],
    summary: "The stream's media playlist: a live replay window, or a video on demand's period",
    request: { params: idParams, query: mediaQuery },
    responses: {
      200: text("The playlist", M3U8),
      400: error("A held request for a part more than two past the newest"),
      404: error("Not the caller's"),
      409: error("No part stored yet"),
    },
  }),
  file: createRoute({
    method: "get",
    path: "/api/streams/{id}/{file}",
    tags: ["streams"],
    summary: "init-P.mp4, seg-N.m4s or part-N.P.m4s, as the playlist names them",
    request: {
      params: idParams.extend({
        file: z.string().openapi({ param: { name: "file", in: "path" } }),
      }),
    },
    responses: {
      200: text("The file", "video/mp4"),
      404: error("No such file, or a hinted piece not stored in time"),
    },
  }),
};

/** The caller's view, linked to a stream that can be watched; keeps the view watched. */
async function watching(ctx: StreamContext, c: Context) {
  const row = await ownView(ctx.db, currentPrincipal(c).userId, c.req.param("id") ?? "");
  if (row.stream_id === null || row.mode === null || !WATCHABLE.has(row.stream_state ?? "")) {
    throw new ApiError("conflict", "the stream is not playing");
  }
  await touchView(ctx.db, row.id);
  return { row, streamId: row.stream_id, mode: row.mode };
}

const playlistBody = (c: Context, body: string) =>
  c.body(body, 200, { "content-type": M3U8, "cache-control": "no-store" });

/** The newest part a piece is stored of, and the newest part finished; null for none. */
async function newestParts(ctx: StreamContext, streamId: string) {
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

async function serveFile(
  ctx: StreamContext,
  c: Context,
  watched: { streamId: string; plan: StreamPlan; live: boolean },
) {
  const { streamId, plan } = watched;
  const m = FILE.exec(c.req.param("file") ?? "");
  if (m === null) throw new ApiError("not_found", "no such file");
  const piece = m[3] === undefined ? null : { n: Number(m[3]), p: Number(m[4]) };
  const key = fileKey(streamId, m, piece);
  let stat = await ctx.store.stat(key);
  if (stat === null && piece !== null && watched.live) {
    if (await awaitPiece(ctx, c, streamId, piece)) stat = await ctx.store.stat(key);
  }
  if (stat === null) throw new ApiError("not_found", "no such file");
  const opened = await ctx.store.open(key);
  return c.body(opened.body, 200, {
    "content-type": plan.hasVideo ? "video/mp4" : "audio/mp4",
    "content-length": String(stat.size),
    "cache-control": IMMUTABLE,
  });
}

/**
 * A held low-latency request (`_HLS_msn`, `_HLS_part`): answered once the part or piece it asks
 * for is stored, or with the playlist as it stands after `PART_HOLD_BACK` (inside hls.js's own
 * cut-off for one). One more than two parts past the newest is refused, as HLS says.
 */
async function holdFor(
  ctx: StreamContext,
  c: Context,
  streamId: string,
  asked: { msn: number; part: number | null },
): Promise<void> {
  const newest = await newestParts(ctx, streamId);
  if (asked.msn > Math.max(newest.piece ?? -1, newest.finished ?? -1) + 2) {
    throw new ApiError("bad_request", "that part is too far ahead");
  }
  await waitForStored({
    db: ctx.db,
    bus: ctx.bus,
    streamId,
    msn: asked.msn,
    part: asked.part,
    timeoutMs: ctx.holdMs ?? PART_HOLD_BACK * 1000,
    signal: c.req.raw.signal,
  });
}

/**
 * The media playlist the master names: at low latency the low-latency one, Apple's own for its
 * player (`player=native`).
 */
function mediaUrl(q: { latency?: "low" | undefined; player?: "native" | undefined }): string {
  if (q.latency !== "low") return "index.m3u8";
  return q.player === "native" ? "index.m3u8?latency=low&player=native" : "index.m3u8?latency=low";
}

/** The live playlist, at low latency with its pieces (for Apple's player, `apple`, its own). */
async function liveBody(
  ctx: StreamContext,
  streamId: string,
  parts: PlaylistParts,
  options: Parameters<typeof livePlaylist>[0],
  { low, apple }: { low: boolean; apple: boolean },
): Promise<string> {
  if (!low) return livePlaylist(options);
  return livePlaylist(options, {
    ...(await playlistPieces(ctx.db, streamId, parts, { apple })),
    pieceUrl: (n, p) => `part-${String(n)}.${String(p)}.m4s`,
  });
}

export function registerStreamRoutes(app: OpenAPIHono, context: StreamContext | undefined): void {
  app.openapi(routes.create, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    const id = await startView(ctx, userId, c.req.valid("json"));
    return c.json(await present(ctx, await ownView(ctx.db, userId, id)), 201);
  });

  app.openapi(routes.view, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    let row = await ownView(ctx.db, userId, c.req.valid("param").id);
    if (row.next_quality !== null) {
      await settleSwitch(ctx.db, row.id);
      row = await ownView(ctx.db, userId, row.id);
    }
    if (row.state !== "failed" && row.state !== "stopped") await touchView(ctx.db, row.id);
    return c.json(await present(ctx, row), 200);
  });

  app.openapi(routes.leave, async (c) => {
    const ctx = need(context);
    const row = await ownView(ctx.db, currentPrincipal(c).userId, c.req.valid("param").id);
    await leaveView(ctx.db, row.id);
    return c.body(null, 204);
  });

  app.openapi(routes.jump, async (c) => {
    const ctx = need(context);
    const { row, streamId, mode } = await watching(ctx, c);
    if (mode !== "on_demand") throw new ApiError("conflict", "only a video on demand can jump");
    await jumpTo(ctx, row, streamId, c.req.valid("json").at);
    return c.json(
      await present(ctx, await ownView(ctx.db, currentPrincipal(c).userId, row.id)),
      202,
    );
  });

  app.openapi(routes.quality, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    const { row, streamId } = await watching(ctx, c);
    await switchQuality(ctx, row, streamId, c.req.valid("json"), userId);
    return c.json(await present(ctx, await ownView(ctx.db, userId, row.id)), 202);
  });

  app.openapi(routes.master, async (c) => {
    const ctx = need(context);
    const { row, streamId, mode } = await watching(ctx, c);
    if ((await playlistParts(ctx.db, streamId, mode)) === null) {
      throw new ApiError("conflict", "the stream has no part yet");
    }
    const plan = row.plan as StreamPlan;
    return playlistBody(
      c,
      masterPlaylist({
        bandwidth: plan.bandwidth,
        codecs: plan.codecs,
        resolution:
          plan.width === null || plan.height === null
            ? null
            : { width: plan.width, height: plan.height },
        media: mediaUrl(c.req.valid("query")),
      }),
    );
  });

  app.openapi(routes.media, async (c) => {
    const ctx = need(context);
    const { row, streamId, mode } = await watching(ctx, c);
    const query = c.req.valid("query");
    const low = mode === "live" && query.latency === "low";
    const apple = query.player === "native";
    if (low && query._HLS_msn !== undefined) {
      await holdFor(ctx, c, streamId, { msn: query._HLS_msn, part: query._HLS_part ?? null });
    }
    const parts = await playlistParts(ctx.db, streamId, mode);
    if (parts === null) throw new ApiError("conflict", "the stream has no part yet");
    const { target_seconds } = await ctx.db
      .selectFrom("streams")
      .select("target_seconds")
      .where("id", "=", streamId)
      .executeTakeFirstOrThrow();
    const options = {
      segments: parts.segments,
      targetSeconds: target_seconds,
      ended: row.stream_state === "ended",
      initUrl: `init-${String(parts.initPeriod)}.mp4`,
      segmentUrl: (n: number) => `seg-${String(n)}.m4s`,
      programDateTime: mode === "live" ? parts.programDateTime : undefined,
    };
    return playlistBody(
      c,
      mode === "live"
        ? await liveBody(ctx, streamId, parts, options, { low, apple })
        : eventPlaylist(options, parts.startS),
    );
  });

  app.openapi(routes.file, async (c) => {
    const ctx = need(context);
    const { row, streamId, mode } = await watching(ctx, c);
    return serveFile(ctx, c, {
      streamId,
      plan: row.plan as StreamPlan,
      live: mode === "live" && row.stream_state !== "ended",
    });
  });
}
