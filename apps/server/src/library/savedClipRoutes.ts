import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ApiErrorBody,
  RenameClipBody,
  SavedClip,
  SaveClipAnswer,
  SaveClipBody,
} from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { ApiError } from "../api/errors.ts";
import { currentPrincipal } from "../api/principal.ts";
import { listClips, removeClip, renameClip, saveClip } from "./savedClips.ts";

/**
 * Library › Clips (docs/sharing.md#clips): the person's saved clips. Registered before
 * `/api/library/{id}`, whose id is a uuid: `/api/library/clips` is this list, not an entry.
 */

const json = <S extends z.ZodType>(schema: S, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const error = (description: string) => json(ApiErrorBody, description);
const body = <S extends z.ZodType>(schema: S) => ({
  body: { required: true, content: { "application/json": { schema } } },
});
const id = z.uuid().openapi({ param: { name: "id", in: "path" } });
const clipId = z.uuid().openapi({ param: { name: "clipId", in: "path" } });

const listRoute = createRoute({
  method: "get",
  path: "/api/library/clips",
  tags: ["library"],
  summary: "The caller's saved clips with their videos, newest first",
  responses: { 200: json(z.array(SavedClip), "The clips") },
});

const saveRoute = createRoute({
  method: "post",
  path: "/api/library/{id}/clips",
  tags: ["library"],
  summary: "Save a clip of the caller's own entry (the same range again answers the one saved)",
  request: { params: z.object({ id }), ...body(SaveClipBody) },
  responses: {
    200: json(SaveClipAnswer, "The clip, saved before (`created` false)"),
    201: json(SaveClipAnswer, "The clip, saved now (`created` true)"),
    400: error(
      "The clip is past the video's end, too short, or of a file whose length isn't known",
    ),
    404: error("No such entry of the caller's"),
    409: error("Clips are off on this server (UROBOROS_CLIPS_ENABLED)"),
  },
});

const renameRoute = createRoute({
  method: "patch",
  path: "/api/library/clips/{clipId}",
  tags: ["library"],
  summary: "Name a saved clip, apart from its video's title (null or empty: no name)",
  request: { params: z.object({ clipId }), ...body(RenameClipBody) },
  responses: { 200: json(SavedClip, "The clip"), 404: error("No such clip of the caller's") },
});

const removeRoute = createRoute({
  method: "delete",
  path: "/api/library/clips/{clipId}",
  tags: ["library"],
  summary: "Remove a saved clip (its video stays)",
  request: { params: z.object({ clipId }) },
  responses: { 204: { description: "Removed" }, 404: error("No such clip of the caller's") },
});

export function registerSavedClipRoutes(
  app: OpenAPIHono,
  db: Kysely<Database>,
  clipsEnabled = true,
): void {
  const me = (c: Parameters<typeof currentPrincipal>[0]) => currentPrincipal(c).userId;
  app.openapi(listRoute, async (c) => c.json(await listClips(db, me(c)), 200));
  app.openapi(saveRoute, async (c) => {
    if (!clipsEnabled) throw new ApiError("conflict", "clips are off on this server");
    const answer = await saveClip(db, me(c), c.req.valid("param").id, c.req.valid("json"));
    return answer.created ? c.json(answer, 201) : c.json(answer, 200);
  });
  app.openapi(renameRoute, async (c) =>
    c.json(await renameClip(db, me(c), c.req.valid("param").clipId, c.req.valid("json").name), 200),
  );
  app.openapi(removeRoute, async (c) => {
    await removeClip(db, me(c), c.req.valid("param").clipId);
    return c.body(null, 204);
  });
}
