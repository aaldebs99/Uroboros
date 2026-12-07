import { createRoute, type OpenAPIHono, type z } from "@hono/zod-openapi";
import { ApiErrorBody, LibraryBulkEditBody, LibraryIdsBody } from "@uroboros/contract";
import type { Kysely } from "kysely";
import { currentPrincipal } from "../api/principal.ts";
import type { Database } from "../db/schema.ts";
import { editEntries, removeEntries } from "./bulk.ts";

const error = (description: string) => ({
  description,
  content: { "application/json": { schema: ApiErrorBody } },
});
const body = <S extends z.ZodType>(schema: S) => ({
  body: { required: true, content: { "application/json": { schema } } },
});
const tags = ["library"];
const notOwned = error("An id that is no entry of the caller's; nothing changed");

const editRoute = createRoute({
  method: "post",
  path: "/api/library/bulk/edit",
  tags,
  summary: "Edit several library entries, each with its own patch, all or nothing",
  request: body(LibraryBulkEditBody),
  responses: {
    204: { description: "Edited" },
    400: error("A bad body, or one entry's refused change (its title first); nothing changed"),
    404: notOwned,
  },
});

const deleteRoute = createRoute({
  method: "post",
  path: "/api/library/bulk/delete",
  tags,
  summary:
    "Remove several entries from the caller's library (the shared files stay), all or nothing",
  request: body(LibraryIdsBody),
  responses: { 204: { description: "Removed" }, 400: error("A bad body"), 404: notOwned },
});

/**
 * The library's bulk routes (docs/library.md#editing-several-at-once). Registered before one
 * entry's, so `bulk` is never taken for an entry id.
 */
export function registerLibraryBulkRoutes(app: OpenAPIHono, db: Kysely<Database>): void {
  app.openapi(editRoute, async (c) => {
    await editEntries(db, currentPrincipal(c).userId, c.req.valid("json").items);
    return c.body(null, 204);
  });

  app.openapi(deleteRoute, async (c) => {
    await removeEntries(db, currentPrincipal(c).userId, c.req.valid("json").ids);
    return c.body(null, 204);
  });
}
