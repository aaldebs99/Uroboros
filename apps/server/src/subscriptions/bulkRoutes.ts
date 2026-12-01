import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ApiErrorBody,
  Subscription,
  SubscriptionBulkEditBody,
  SubscriptionIdsBody,
} from "@uroboros/contract";
import { currentPrincipal } from "../api/principal.ts";
import type { DownloadContext } from "../downloads/dispatch.ts";
import { need } from "../downloads/routes.ts";
import { checkSubscriptions, deleteSubscriptions, updateSubscriptions } from "./bulk.ts";

const json = <S extends z.ZodType>(schema: S, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const error = (description: string) => json(ApiErrorBody, description);
const body = <S extends z.ZodType>(schema: S) => ({
  body: { required: true, content: { "application/json": { schema } } },
});
const tags = ["subscriptions"];
const notOwned = error("An id that is no subscription of the caller's; nothing changed");

const editRoute = createRoute({
  method: "post",
  path: "/api/subscriptions/bulk/edit",
  tags,
  summary: "Edit, pause or resume several subscriptions, each with its own patch, all or nothing",
  request: body(SubscriptionBulkEditBody),
  responses: {
    200: json(z.array(Subscription), "Edited, in the order asked"),
    400: error(
      "A bad body, or one subscription's refused change (its title first); nothing changed",
    ),
    404: notOwned,
  },
});

const deleteRoute = createRoute({
  method: "post",
  path: "/api/subscriptions/bulk/delete",
  tags,
  summary: "Unsubscribe from several subscriptions, all or nothing",
  request: body(SubscriptionIdsBody),
  responses: { 204: { description: "Unsubscribed" }, 400: error("A bad body"), 404: notOwned },
});

const checkRoute = createRoute({
  method: "post",
  path: "/api/subscriptions/bulk/check",
  tags,
  summary: "Check several subscriptions now, in full, all or nothing",
  request: body(SubscriptionIdsBody),
  responses: {
    202: json(z.array(Subscription), "Checks queued, in the order asked"),
    400: error("A bad body"),
    404: notOwned,
    409: error("One of them is paused; nothing queued"),
  },
});

/**
 * The bulk routes (docs/automation.md#editing-several-at-once). Registered before one
 * subscription's, whose `/{id}/check` would otherwise take `/bulk/check` and refuse its id.
 */
export function registerBulkSubscriptionRoutes(
  app: OpenAPIHono,
  ctx: DownloadContext | undefined,
): void {
  app.openapi(editRoute, async (c) => {
    const { items } = c.req.valid("json");
    return c.json(await updateSubscriptions(need(ctx), currentPrincipal(c).userId, items), 200);
  });

  app.openapi(deleteRoute, async (c) => {
    await deleteSubscriptions(need(ctx), currentPrincipal(c).userId, c.req.valid("json").ids);
    return c.body(null, 204);
  });

  app.openapi(checkRoute, async (c) => {
    const { ids } = c.req.valid("json");
    return c.json(await checkSubscriptions(need(ctx), currentPrincipal(c).userId, ids), 202);
  });
}
