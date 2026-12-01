import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { ApiErrorBody, StreamCheck, StreamRequest, StreamView } from "@uroboros/contract";
import { currentPrincipal } from "../api/principal.ts";
import { savedChannelId } from "../streamChannels/store.ts";
import {
  checkChannel,
  checkJobKey,
  createCheck,
  type CheckRow,
  ownCheck,
  toStreamCheck,
} from "./checks.ts";
import { need, present, type StreamContext } from "./context.ts";
import { watchChecked } from "./start.ts";
import { MAX_LIVE_VIEWS, ownView } from "./views.ts";

/**
 * Checking a link before watching it (docs/streams.md#checking-a-link): what it is, whose channel,
 * and watching it from there. Under `/api/stream-checks`, apart from `/api/streams/{id}/{file}`.
 */

const json = <S extends z.ZodType>(schema: S, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const error = (description: string) => json(ApiErrorBody, description);
const idParams = z.object({ id: z.uuid().openapi({ param: { name: "id", in: "path" } }) });

const routes = {
  create: createRoute({
    method: "post",
    path: "/api/stream-checks",
    tags: ["streams"],
    summary: "Check a link before watching it: a worker asks the site what it is and whose channel",
    request: { body: { content: { "application/json": { schema: StreamRequest } } } },
    responses: { 201: json(StreamCheck, "The check, its probe queued") },
  }),
  view: createRoute({
    method: "get",
    path: "/api/stream-checks/{id}",
    tags: ["streams"],
    summary: "A link's check: ask until its outcome is set",
    request: { params: idParams },
    responses: { 200: json(StreamCheck, "The check"), 404: error("Not the caller's, or gone") },
  }),
  watch: createRoute({
    method: "post",
    path: "/api/stream-checks/{id}/watch",
    tags: ["streams"],
    summary: "Watch a checked link: its stream starts without asking the site again",
    request: { params: idParams },
    responses: {
      201: json(StreamView, "The stream"),
      404: error("Not the caller's, or gone"),
      409: error("The link has no stream to watch"),
      429: error(`The caller already watches ${String(MAX_LIVE_VIEWS)} streams`),
    },
  }),
};

async function shown(ctx: StreamContext, userId: string, row: CheckRow) {
  const channel = checkChannel(row);
  const saved = channel === null ? null : await savedChannelId(ctx.db, userId, channel);
  return toStreamCheck(row, saved);
}

export function registerStreamCheckRoutes(
  app: OpenAPIHono,
  context: StreamContext | undefined,
): void {
  app.openapi(routes.create, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    const id = await createCheck(ctx.db, userId, c.req.valid("json"));
    await ctx.queues.probe.add("stream-check", { checkId: id }, { key: checkJobKey(id) });
    return c.json(await shown(ctx, userId, await ownCheck(ctx.db, userId, id)), 201);
  });

  app.openapi(routes.view, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    return c.json(
      await shown(ctx, userId, await ownCheck(ctx.db, userId, c.req.valid("param").id)),
      200,
    );
  });

  app.openapi(routes.watch, async (c) => {
    const ctx = need(context);
    const { userId } = currentPrincipal(c);
    const check = await ownCheck(ctx.db, userId, c.req.valid("param").id);
    const id = await watchChecked(ctx, userId, check);
    return c.json(await present(ctx, await ownView(ctx.db, userId, id)), 201);
  });
}
