import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ApiErrorBody,
  NowPlayingAnswer,
  PlayingClaim,
  PlayingClaimBody,
  PlayingPlaceBody,
} from "@uroboros/contract";
import type { Kysely } from "kysely";
import { ApiError } from "../api/errors.ts";
import { currentPrincipal } from "../api/principal.ts";
import type { Database } from "../db/schema.ts";
import { getPreferences } from "../library/preferences.ts";
import { claimPlaying, clearPlaying, nowPlaying, placePlaying } from "./playing.ts";

/** `/api/me/playing`: what the caller plays, for their other devices (docs/library.md "Mini player"). */

const json = <S extends z.ZodType>(schema: S, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const error = (description: string) => json(ApiErrorBody, description);
const params = z.object({ id: z.uuid().openapi({ param: { name: "id", in: "path" } }) });
const body = <S extends z.ZodType>(schema: S) => ({
  body: { required: true, content: { "application/json": { schema } } },
});
const NOT_IT = "Not what the caller is playing (now)";

const routes = {
  get: createRoute({
    method: "get",
    path: "/api/me/playing",
    tags: ["library"],
    summary: "What the caller is playing, or was: the last playback to start on any device",
    responses: { 200: json(NowPlayingAnswer, "It, or null") },
  }),
  claim: createRoute({
    method: "post",
    path: "/api/me/playing",
    tags: ["library"],
    summary: "Playback started: what the caller's other devices offer from now on",
    request: body(PlayingClaimBody),
    responses: {
      201: json(PlayingClaim, "The claim to report under"),
      404: error("No such entry or stream of the caller's"),
      409: error("The caller has the mini player off, or the stream isn't playing"),
    },
  }),
  place: createRoute({
    method: "put",
    path: "/api/me/playing/{id}",
    tags: ["library"],
    summary: "Where that playback is",
    request: { params, ...body(PlayingPlaceBody) },
    responses: { 204: { description: "Saved" }, 404: error(NOT_IT) },
  }),
  clear: createRoute({
    method: "delete",
    path: "/api/me/playing/{id}",
    tags: ["library"],
    summary: "Closed or finished: no device offers it any more",
    request: { params },
    responses: { 204: { description: "Forgotten" }, 404: error(NOT_IT) },
  }),
};

export function registerNowPlayingRoutes(app: OpenAPIHono, db: Kysely<Database>): void {
  app.openapi(routes.get, async (c) =>
    c.json({ playing: await nowPlaying(db, currentPrincipal(c).userId) }, 200),
  );
  app.openapi(routes.claim, async (c) => {
    const { userId } = currentPrincipal(c);
    if (!(await getPreferences(db, userId)).miniPlayer) {
      throw new ApiError("conflict", "the mini player is off");
    }
    return c.json({ id: await claimPlaying(db, userId, c.req.valid("json")) }, 201);
  });
  app.openapi(routes.place, async (c) => {
    const { userId } = currentPrincipal(c);
    await placePlaying(db, userId, c.req.valid("param").id, c.req.valid("json"));
    return c.body(null, 204);
  });
  app.openapi(routes.clear, async (c) => {
    await clearPlaying(db, currentPrincipal(c).userId, c.req.valid("param").id);
    return c.body(null, 204);
  });
}
