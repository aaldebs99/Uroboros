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
import { checkChannel, type CheckRow, ownCheck } from "../streams/checks.ts";
import { need, present, type StreamContext } from "../streams/context.ts";
import type { PendingStream } from "../streams/link.ts";
import { startView } from "../streams/start.ts";
import { MAX_LIVE_VIEWS, ownView } from "../streams/views.ts";
import { checkLiveNow, liveCheckKey } from "./due.ts";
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
    summary: "Change a saved channel's name, quality, check rate or notifications",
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
  check: createRoute({
    method: "post",
    path: "/api/stream-channels/{id}/check",
    tags: TAGS,
    summary: "Check now whether a saved channel is live",
    request: { params: idParams },
    responses: { 202: { description: "Queued" }, 404: error("Not the caller's") },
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
      429: error(`The caller already watches ${String(MAX_LIVE_VIEWS)} streams`),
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
    const rows = await listChannels(ctx.db, currentPrincipal(c).userId);
    return c.json(rows.map(toStreamChannel), 200);
  });

  app.openapi(routes.save, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    const { checkId, ...given } = c.req.valid("json");
    const check = await ownCheck(ctx.db, userId, checkId);
    const found = checkChannel(check);
    if (found === null) throw new ApiError("conflict", "this link belongs to no channel to save");
    const id = await saveChannel(ctx.db, userId, found, {
      ...given,
      quality: check.quality,
      live: liveOf(check),
    });
    return c.json(toStreamChannel(await ownChannel(ctx.db, userId, id)), 201);
  });

  app.openapi(routes.edit, async (c) => {
    const ctx = need(context);
    const row = await editChannel(
      ctx.db,
      currentPrincipal(c).userId,
      c.req.valid("param").id,
      c.req.valid("json"),
    );
    return c.json(toStreamChannel(row), 200);
  });

  app.openapi(routes.remove, async (c) => {
    const ctx = need(context);
    const { id } = c.req.valid("param");
    await deleteChannel(ctx.db, currentPrincipal(c).userId, id);
    await ctx.queues.live.removeQueued(liveCheckKey(id));
    return c.body(null, 204);
  });

  app.openapi(routes.check, async (c) => {
    const ctx = need(context);
    const ch = await ownChannel(ctx.db, currentPrincipal(c).userId, c.req.valid("param").id);
    await checkLiveNow(ctx.queues.live, ch.id);
    return c.body(null, 202);
  });

  app.openapi(routes.watch, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    const ch = await ownChannel(ctx.db, userId, c.req.valid("param").id);
    const id = await startView(ctx, userId, {
      url: ch.live_url,
      quality: ch.quality,
      videoCodecs: c.req.valid("json").videoCodecs,
    });
    return c.json(await present(ctx, await ownView(ctx.db, userId, id)), 201);
  });
}
