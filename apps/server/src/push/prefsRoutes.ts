import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { NotificationPrefs, NotificationPrefsPatch } from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { currentPrincipal } from "../api/principal.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import { republishHeld } from "../downloads/sizeToast.ts";
import { getPrefs, patchPrefs } from "./prefs.ts";

const prefs = {
  description: "The choices",
  content: { "application/json": { schema: NotificationPrefs } },
};

const getRoute = createRoute({
  method: "get",
  path: "/api/me/notifications",
  tags: ["push"],
  summary: "Which kinds of notification the caller gets, in the bell and pushed (all by default)",
  responses: { 200: prefs },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/me/notifications",
  tags: ["push"],
  summary: "Turn kinds of notification on or off, in the bell, pushed or as a toast that asks",
  request: {
    body: { required: true, content: { "application/json": { schema: NotificationPrefsPatch } } },
  },
  responses: { 200: prefs },
});

/** The caller's notification choices (docs/push.md). */
export function registerNotificationPrefRoutes(app: OpenAPIHono, db: Kysely<Database>): void {
  app.openapi(getRoute, async (c) => c.json(await getPrefs(db, currentPrincipal(c).userId), 200));
  app.openapi(patchRoute, async (c) => {
    const { userId } = currentPrincipal(c);
    const patch = c.req.valid("json");
    const prefs = await patchPrefs(db, userId, patch);
    if (patch.toast !== undefined) await republishHeld(db, userId);
    // Their open pages ask again what the cookies' toasts are.
    if (patch.toast?.cookies !== undefined)
      await publishDownloadEvent(db, { kind: "requests", userId });
    return c.json(prefs, 200);
  });
}
