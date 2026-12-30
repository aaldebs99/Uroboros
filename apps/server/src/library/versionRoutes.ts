import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { ApiErrorBody, RefetchBody, SetVersionBody } from "@uroboros/contract";
import type { Kysely } from "kysely";
import { currentPrincipal } from "../api/principal.ts";
import type { Database } from "../db/schema.ts";
import type { DownloadContext } from "../downloads/dispatch.ts";
import { requestRefetch } from "./refetch.ts";
import { deleteVersion, setVersion } from "./versions.ts";

/** A library entry's versions (docs/library.md "Versions"): fetch it again, switch, delete one. */

const tags = ["library"];
const id = z.uuid().openapi({ param: { name: "id", in: "path" } });
const error = (description: string) => ({
  description,
  content: { "application/json": { schema: ApiErrorBody } },
});

const refetchRoute = createRoute({
  method: "post",
  path: "/api/library/{id}/refetch",
  tags,
  summary:
    "Fetch the video again as a new version of the caller's own entry, unless the site still has the same file; a `refetch` live event says how it went",
  request: {
    params: z.object({ id }),
    body: { required: false, content: { "application/json": { schema: RefetchBody } } },
  },
  responses: {
    202: { description: "Asking the site, then fetching" },
    404: error("No such entry of the caller's own"),
    409: error("Nowhere to fetch it from, or already being fetched again"),
    503: error("Downloads are not available"),
  },
});

const setVersionRoute = createRoute({
  method: "put",
  path: "/api/library/{id}/version",
  tags,
  summary: "Play another of the caller's own entry's versions",
  request: {
    params: z.object({ id }),
    body: { required: true, content: { "application/json": { schema: SetVersionBody } } },
  },
  responses: {
    204: { description: "Its current version now" },
    404: error("No such entry of the caller's own, or no such version of it"),
    409: error("Another of the caller's entries plays that copy"),
  },
});

const deleteVersionRoute = createRoute({
  method: "delete",
  path: "/api/library/{id}/versions/{versionId}",
  tags,
  summary: "Remove one of the caller's own entry's versions; the newest left plays",
  request: {
    params: z.object({
      id,
      versionId: z.uuid().openapi({ param: { name: "versionId", in: "path" } }),
    }),
  },
  responses: {
    204: { description: "Removed" },
    404: error("No such entry of the caller's own, or no such version of it"),
    409: error("Its only version (remove the entry instead), or none other can play"),
  },
});

export function registerVersionRoutes(
  app: OpenAPIHono,
  db: Kysely<Database>,
  ctx: DownloadContext | undefined,
): void {
  app.openapi(refetchRoute, async (c) => {
    // An empty body asks without forcing.
    const body = RefetchBody.safeParse(await c.req.json().catch(() => ({})));
    const force = body.success && body.data.force;
    await requestRefetch(ctx, db, currentPrincipal(c).userId, c.req.valid("param").id, force);
    return c.body(null, 202);
  });

  app.openapi(setVersionRoute, async (c) => {
    const { id: entryId } = c.req.valid("param");
    await setVersion(db, currentPrincipal(c).userId, entryId, c.req.valid("json").versionId);
    return c.body(null, 204);
  });

  app.openapi(deleteVersionRoute, async (c) => {
    const { id: entryId, versionId } = c.req.valid("param");
    await deleteVersion(db, currentPrincipal(c).userId, entryId, versionId);
    return c.body(null, 204);
  });
}
