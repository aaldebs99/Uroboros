import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  AdminHealth,
  ApiErrorBody,
  TaskEventsPage,
  TaskKind,
  TaskOutcome,
} from "@uroboros/contract";
import type { Kysely } from "kysely";
import { currentPrincipal } from "../api/principal.ts";
import { requireAdmin } from "../auth/guard.ts";
import type { Database } from "../db/schema.ts";
import { adminHealth, type Self } from "./report.ts";
import { listTaskEvents } from "./taskEvents.ts";

const healthRoute = createRoute({
  method: "get",
  path: "/api/admin/health",
  tags: ["admin"],
  summary: "The replicas, the version, and the rate limits sites put on the server (admins)",
  responses: {
    200: { description: "Health", content: { "application/json": { schema: AdminHealth } } },
    403: {
      description: "Not an admin",
      content: { "application/json": { schema: ApiErrorBody } },
    },
  },
});

const taskEventsRoute = createRoute({
  method: "get",
  path: "/api/admin/task-events",
  tags: ["admin"],
  summary: "What the automated tasks did in the past week, newest first (admins)",
  request: {
    query: z.object({
      task: TaskKind.optional().openapi({ param: { name: "task", in: "query" } }),
      outcome: TaskOutcome.optional().openapi({ param: { name: "outcome", in: "query" } }),
      before: z
        .string()
        .max(512)
        .optional()
        .openapi({ param: { name: "before", in: "query" } }),
    }),
  },
  responses: {
    200: { description: "A page", content: { "application/json": { schema: TaskEventsPage } } },
    400: {
      description: "Not a cursor this server made",
      content: { "application/json": { schema: ApiErrorBody } },
    },
    403: {
      description: "Not an admin",
      content: { "application/json": { schema: ApiErrorBody } },
    },
  },
});

/** Admin › Health (docs/health.md), answered by this replica (`replicaId`, when it checks in). */
export function registerHealthRoutes(
  app: OpenAPIHono,
  deps: { db: Kysely<Database>; version: string; replicaId?: string | undefined },
): void {
  const self: Self = { id: deps.replicaId ?? null, version: deps.version };
  app.openapi(healthRoute, async (c) => {
    const principal = currentPrincipal(c);
    requireAdmin(principal);
    return c.json(await adminHealth(deps.db, self, principal.userId), 200);
  });
  app.openapi(taskEventsRoute, async (c) => {
    const principal = currentPrincipal(c);
    requireAdmin(principal);
    return c.json(await listTaskEvents(deps.db, principal.userId, c.req.valid("query")), 200);
  });
}
