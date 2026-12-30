import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { ApiErrorBody, RefetchQueued, SetVersionBody } from "@uroboros/contract";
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
  summary: "Fetch the video again as a new version of the caller's own entry",
  request: { params: z.object({ id }) },
  responses: {
    202: {
      description: "Queued: its download is in the caller's Downloads",
      content: { "application/json": { schema: RefetchQueued } },
    },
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
    409: error("Its only version: remove the entry instead"),
  },
});

export function registerVersionRoutes(
  app: OpenAPIHono,
  db: Kysely<Database>,
  ctx: DownloadContext | undefined,
): void {
  app.openapi(refetchRoute, async (c) => {
    const downloadId = await requestRefetch(
      ctx,
      db,
      currentPrincipal(c).userId,
      c.req.valid("param").id,
    );
    return c.json({ downloadId }, 202);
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
