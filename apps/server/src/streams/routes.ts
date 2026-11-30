import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { ApiErrorBody, StreamJump, StreamRequest, StreamView } from "@uroboros/contract";
import { sql } from "kysely";
import type { Context } from "hono";
import { notify } from "../db/notifications.ts";
import { ApiError } from "../api/errors.ts";
import { currentPrincipal } from "../api/principal.ts";
import type { DownloadContext } from "../downloads/dispatch.ts";
import type { MediaStore } from "../storage/index.ts";
import { masterPlaylist } from "../transcode/hls.ts";
import { initKey, probeJobKey, pullJobKey, segmentKey } from "./keys.ts";
import { playlistParts, streamProgress } from "./parts.ts";
import type { StreamPlan } from "./plan.ts";
import { eventPlaylist, livePlaylist } from "./playlist.ts";
import {
  createView,
  leaveView,
  liveViewCount,
  MAX_LIVE_VIEWS,
  ownView,
  toStreamView,
  touchView,
  viewersOf,
  type ViewRow,
} from "./views.ts";

/** Streams (docs/streams.md): start one, follow it, leave it, jump it, and play its parts. */

export interface StreamContext extends DownloadContext {
  store: MediaStore;
}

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
const FILE = /^(?:init-(\d{1,6})\.mp4|seg-(\d{1,7})\.m4s)$/;
/** States whose stream can still be watched (and jumped, on demand). */
const WATCHABLE = new Set(["queued", "starting", "running", "ended"]);

const routes = {
  create: createRoute({
    method: "post",
    path: "/api/streams",
    tags: ["streams"],
    summary: "Stream a link: probed, then pulled while the caller watches, live or on demand",
    request: { body: { content: { "application/json": { schema: StreamRequest } } } },
    responses: {
      201: json(StreamView, "The stream, probing"),
      429: error(`The caller already watches ${String(MAX_LIVE_VIEWS)} streams`),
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
  master: createRoute({
    method: "get",
    path: "/api/streams/{id}/master.m3u8",
    tags: ["streams"],
    summary: "The stream's multivariant HLS playlist",
    request: { params: idParams },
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
    request: { params: idParams },
    responses: {
      200: text("The playlist", M3U8),
      404: error("Not the caller's"),
      409: error("No part stored yet"),
    },
  }),
  file: createRoute({
    method: "get",
    path: "/api/streams/{id}/{file}",
    tags: ["streams"],
    summary: "init-P.mp4 or seg-N.m4s, as the playlist names them",
    request: {
      params: idParams.extend({
        file: z.string().openapi({ param: { name: "file", in: "path" } }),
      }),
    },
    responses: { 200: text("The file", "video/mp4"), 404: error("No such file") },
  }),
};

/** Streams need queues and storage; `gen` and tests without them get 503. */
function need(ctx: StreamContext | undefined): StreamContext {
  if (ctx === undefined) throw new ApiError("unavailable", "streams are not available");
  return ctx;
}

async function present(ctx: StreamContext, row: ViewRow) {
  if (row.stream_id === null || row.mode === null) {
    return toStreamView(row, { viewers: 0, period: null, pulled: null });
  }
  const progress = await streamProgress(ctx.db, row.stream_id, row.mode);
  return toStreamView(row, { ...progress, viewers: await viewersOf(ctx.db, row.stream_id) });
}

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

async function serveFile(ctx: StreamContext, c: Context, streamId: string, plan: StreamPlan) {
  const m = FILE.exec(c.req.param("file") ?? "");
  if (m === null) throw new ApiError("not_found", "no such file");
  const key =
    m[1] === undefined ? segmentKey(streamId, Number(m[2])) : initKey(streamId, Number(m[1]));
  const stat = await ctx.store.stat(key);
  if (stat === null) throw new ApiError("not_found", "no such file");
  const opened = await ctx.store.open(key);
  return c.body(opened.body, 200, {
    "content-type": plan.hasVideo ? "video/mp4" : "audio/mp4",
    "content-length": String(stat.size),
    "cache-control": IMMUTABLE,
  });
}

/**
 * Restarts a video on demand's pull at `at`: the running pull hears of it at once (on the bus) and
 * would see it at its next look anyway, or a new one starts.
 */
async function jumpTo(ctx: StreamContext, row: ViewRow, streamId: string, at: number) {
  const end = row.duration === null ? at : Math.max(0, row.duration - 1);
  await ctx.db
    .updateTable("streams")
    .set({
      wanted_from: Math.min(at, end),
      state: sql`CASE WHEN state = 'ended' THEN 'queued' ELSE state END`,
      ended_at: null,
    })
    .where("id", "=", streamId)
    .execute();
  await notify(ctx.db, "uroboros_streams", JSON.stringify({ jumped: streamId }));
  await ctx.queues.stream.add("stream", { streamId }, { key: pullJobKey(streamId) });
}

export function registerStreamRoutes(app: OpenAPIHono, context: StreamContext | undefined): void {
  app.openapi(routes.create, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    const body = c.req.valid("json");
    if ((await liveViewCount(ctx.db, userId)) >= MAX_LIVE_VIEWS) {
      throw new ApiError(
        "too_many_requests",
        `you can watch ${String(MAX_LIVE_VIEWS)} streams at once`,
      );
    }
    const id = await createView(ctx.db, userId, body.url, body.quality);
    await ctx.queues.probe.add(
      "stream",
      { viewId: id, videoCodecs: body.videoCodecs },
      { key: probeJobKey(id) },
    );
    return c.json(await present(ctx, await ownView(ctx.db, userId, id)), 201);
  });

  app.openapi(routes.view, async (c) => {
    const ctx = need(context);
    const row = await ownView(ctx.db, currentPrincipal(c).userId, c.req.valid("param").id);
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
        media: "index.m3u8",
      }),
    );
  });

  app.openapi(routes.media, async (c) => {
    const ctx = need(context);
    const { row, streamId, mode } = await watching(ctx, c);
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
    };
    return playlistBody(
      c,
      mode === "live" ? livePlaylist(options) : eventPlaylist(options, parts.startS),
    );
  });

  app.openapi(routes.file, async (c) => {
    const ctx = need(context);
    const { row, streamId } = await watching(ctx, c);
    return serveFile(ctx, c, streamId, row.plan as StreamPlan);
  });
}
