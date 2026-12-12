import { extname } from "node:path";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ApiErrorBody,
  NewStreamChannel,
  StreamChannel,
  StreamChannelEdit,
  StreamView,
  StreamWatch,
} from "@uroboros/contract";
import { ApiError } from "../api/errors.ts";
import { currentPrincipal } from "../api/principal.ts";
import { serve } from "../downloads/libraryRoutes.ts";
import { vodsUnderWay, vodUnderWay } from "../downloads/live.ts";
import { contentTypeOf } from "../storage/contentType.ts";
import { checkChannel, type CheckRow, ownCheck } from "../streams/checks.ts";
import { need, present, type StreamContext } from "../streams/context.ts";
import type { PendingStream } from "../streams/link.ts";
import { startView } from "../streams/start.ts";
import { ownView } from "../streams/views.ts";
import { checkLiveNow, checkLooked, LOOK_FRESH_MS, liveCheckKey } from "./due.ts";
import {
  deleteChannel,
  editChannel,
  listChannels,
  ownChannel,
  type SavedLive,
  saveChannel,
  toStreamChannel,
} from "./store.ts";

/**
 * A person's saved stream channels (docs/streams.md#channels): saved from a checked link, listed
 * with what their last check saw, changed, checked now, watched, and removed.
 */

const json = <S extends z.ZodType>(schema: S, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const error = (description: string) => json(ApiErrorBody, description);
const binary = (description: string, type: string) => ({
  description,
  content: { [type]: { schema: z.string().openapi({ format: "binary" }) } },
});
const body = <S extends z.ZodType>(schema: S) => ({
  body: { content: { "application/json": { schema } } },
});
const idParams = z.object({ id: z.uuid().openapi({ param: { name: "id", in: "path" } }) });
const TAGS = ["streams"];

const routes = {
  list: createRoute({
    method: "get",
    path: "/api/stream-channels",
    tags: TAGS,
    summary: "The caller's saved stream channels, those live first",
    responses: { 200: json(z.array(StreamChannel), "The channels") },
  }),
  save: createRoute({
    method: "post",
    path: "/api/stream-channels",
    tags: TAGS,
    summary: "Save the channel a checked link belongs to",
    request: body(NewStreamChannel),
    responses: {
      201: json(StreamChannel, "The channel"),
      404: error("No such check of the caller's"),
      409: error("The check found no channel, or the caller saved it already"),
    },
  }),
  edit: createRoute({
    method: "patch",
    path: "/api/stream-channels/{id}",
    tags: TAGS,
    summary: "Change a saved channel's name, check rate, notifications or place in the Library",
    request: { params: idParams, ...body(StreamChannelEdit) },
    responses: { 200: json(StreamChannel, "The channel"), 404: error("Not the caller's") },
  }),
  remove: createRoute({
    method: "delete",
    path: "/api/stream-channels/{id}",
    tags: TAGS,
    summary: "Remove a saved channel",
    request: { params: idParams },
    responses: { 204: { description: "Removed" }, 404: error("Not the caller's") },
  }),
  refresh: createRoute({
    method: "post",
    path: "/api/stream-channels/refresh",
    tags: TAGS,
    summary: `Check the caller's channels never checked in the background, unless checked in the last ${String(LOOK_FRESH_MS / 60_000)} minutes: they are looking`,
    responses: { 202: { description: "Queued" } },
  }),
  check: createRoute({
    method: "post",
    path: "/api/stream-channels/{id}/check",
    tags: TAGS,
    summary: "Check now whether a saved channel is live",
    request: { params: idParams },
    responses: { 202: { description: "Queued" }, 404: error("Not the caller's") },
  }),
  thumbnail: createRoute({
    method: "get",
    path: "/api/stream-channels/{id}/thumbnail",
    tags: TAGS,
    summary:
      "The image a saved channel's site shows of what it is live with, as its last check kept it",
    request: { params: idParams },
    responses: {
      200: binary("The image", "image/jpeg"),
      404: error("Not the caller's, or no image kept"),
    },
  }),
  watch: createRoute({
    method: "post",
    path: "/api/stream-channels/{id}/watch",
    tags: TAGS,
    summary: "Watch a saved channel at its live link: the stream's page says if it isn't live",
    request: { params: idParams, ...body(StreamWatch) },
    responses: {
      201: json(StreamView, "The stream, probing"),
      404: error("Not the caller's"),
      429: error("The caller already watches as many streams as they may at once"),
    },
  }),
};

/** What the check saw, as the saved channel starts out. */
function liveOf(check: CheckRow): SavedLive {
  const facts = { title: check.title, thumbnailUrl: check.thumbnail_url };
  switch (check.outcome) {
    case "live":
      return {
        state: "live",
        videoId: (check.pending as PendingStream | null)?.videoId ?? null,
        ...facts,
      };
    case "upcoming":
      return { state: "upcoming", releaseAt: check.release_at, ...facts };
    case "offline":
      return { state: "offline" };
    default:
      return { state: "unknown" };
  }
}

export function registerStreamChannelRoutes(
  app: OpenAPIHono,
  context: StreamContext | undefined,
): void {
  app.openapi(routes.list, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    const rows = await listChannels(ctx.db, userId);
    // Whether a download of each one's broadcast is under way (Download VOD pastes its live link).
    const vods = await vodsUnderWay(
      ctx.db,
      userId,
      rows.map((r) => r.live_url),
    );
    return c.json(
      rows.map((r) => toStreamChannel(r, vods.get(r.live_url) ?? null)),
      200,
    );
  });

  app.openapi(routes.save, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    const { checkId, ...given } = c.req.valid("json");
    const check = await ownCheck(ctx.db, userId, checkId);
    const found = checkChannel(check);
    if (found === null) throw new ApiError("conflict", "this link belongs to no channel to save");
    const live = liveOf(check);
    const id = await saveChannel(ctx.db, userId, found, { ...given, live });
    // A channel live or scheduled as it is saved is checked at once, for its thumbnail.
    if (live.state === "live" || live.state === "upcoming") await checkLiveNow(ctx.queues.live, id);
    const row = await ownChannel(ctx.db, userId, id);
    return c.json(toStreamChannel(row, await vodUnderWay(ctx.db, userId, row.live_url)), 201);
  });

  app.openapi(routes.edit, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    const row = await editChannel(ctx.db, userId, c.req.valid("param").id, c.req.valid("json"));
    return c.json(toStreamChannel(row, await vodUnderWay(ctx.db, userId, row.live_url)), 200);
  });

  app.openapi(routes.remove, async (c) => {
    const ctx = need(context);
    const { id } = c.req.valid("param");
    await deleteChannel(ctx.db, currentPrincipal(c).userId, id);
    await ctx.queues.live.removeQueued(liveCheckKey(id));
    return c.body(null, 204);
  });

  app.openapi(routes.refresh, async (c) => {
    const ctx = need(context);
    await checkLooked(ctx, currentPrincipal(c).userId);
    return c.body(null, 202);
  });

  app.openapi(routes.check, async (c) => {
    const ctx = need(context);
    const ch = await ownChannel(ctx.db, currentPrincipal(c).userId, c.req.valid("param").id);
    await checkLiveNow(ctx.queues.live, ch.id);
    return c.body(null, 202);
  });

  app.openapi(routes.thumbnail, async (c) => {
    const ctx = need(context);
    const ch = await ownChannel(ctx.db, currentPrincipal(c).userId, c.req.valid("param").id);
    const key = ch.live_thumbnail_key;
    if (key === null) throw new ApiError("not_found", "no live thumbnail");
    return serve(c, ctx.store, key, contentTypeOf(extname(key).slice(1)), null);
  });

  app.openapi(routes.watch, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    const ch = await ownChannel(ctx.db, userId, c.req.valid("param").id);
    // One never checked in the background is checked as it is watched, its state and image fresh.
    await checkLooked(ctx, userId, ch.id);
    const id = await startView(ctx, userId, {
      url: ch.live_url,
      videoCodecs: c.req.valid("json").videoCodecs,
    });
    return c.json(await present(ctx, await ownView(ctx.db, userId, id)), 201);
  });
}
