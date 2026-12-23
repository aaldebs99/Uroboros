import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { ApiErrorBody } from "@uroboros/contract";
import type { Context } from "hono";
import type { Kysely } from "kysely";
import { ApiError } from "../api/errors.ts";
import { currentPrincipal } from "../api/principal.ts";
import type { Database } from "../db/schema.ts";
import { needStore, serve } from "../downloads/libraryRoutes.ts";
import { visibleEntry } from "../sharing/access.ts";
import { linkEntry } from "../sharing/public.ts";
import type { MediaStore } from "../storage/index.ts";
import { scrubSheetKey, scrubVtt } from "./scrub.ts";

/**
 * Serving scrub previews (docs/library.md "Scrub previews"): a video's WebVTT index and its grids,
 * to whoever sees its entry, and under a public link to anyone with the link. The index's cues
 * name the grids relative to it (`scrub/<n>`), so one index serves both.
 */

/** A media's scrub previews, once made. */
export function scrubIndexOf(db: Kysely<Database>, mediaId: string) {
  return db
    .selectFrom("scrub_previews")
    .select(["every_seconds", "frames", "width", "height", "sheets"])
    .where("media_id", "=", mediaId)
    .executeTakeFirst();
}

/** The index's URL under `base` (an item's own path), or null until they are made. */
export async function scrubUrlOf(
  db: Kysely<Database>,
  mediaId: string,
  base: string,
): Promise<string | null> {
  return (await scrubIndexOf(db, mediaId)) === undefined ? null : `${base}/scrub.vtt`;
}

const binary = (description: string, type: string) => ({
  description,
  content: { [type]: { schema: z.string().openapi({ format: "binary" }) } },
});
const missing = (description: string) => ({
  description,
  content: { "application/json": { schema: ApiErrorBody } },
});
const id = z.uuid().openapi({ param: { name: "id", in: "path" } });
const code = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/)
  .openapi({ param: { name: "code", in: "path" } });
const sheet = z.coerce
  .number()
  .int()
  .min(0)
  .openapi({ param: { name: "sheet", in: "path" }, type: "integer" });

const INDEX = {
  summary: "The video's scrub previews' index (WebVTT)",
  description:
    "A `metadata` track labelled `thumbnails` for the player's scrub bar: each cue a still's place in a grid, `scrub/<n>#xywh=x,y,w,h`, relative to this URL (docs/library.md \"Scrub previews\").",
  responses: {
    200: binary("The index", "text/vtt"),
    404: missing("No such entry, or no scrub previews yet"),
  },
};
const GRID = {
  summary: "One grid of the video's scrub previews (JPEG)",
  responses: {
    200: binary("The grid", "image/jpeg"),
    404: missing("No such entry or grid"),
  },
};

const libraryIndex = createRoute({
  method: "get",
  path: "/api/library/{id}/scrub.vtt",
  tags: ["library"],
  request: { params: z.object({ id }) },
  ...INDEX,
});
const libraryGrid = createRoute({
  method: "get",
  path: "/api/library/{id}/scrub/{sheet}",
  tags: ["library"],
  request: { params: z.object({ id, sheet }) },
  ...GRID,
});
/** Anyone may call these: the code is the key (docs/sharing.md). */
const open = { tags: ["public links"], security: [] as [] };
const publicIndex = createRoute({
  ...open,
  method: "get",
  path: "/api/public/s/{code}/items/{id}/scrub.vtt",
  request: { params: z.object({ code, id }) },
  ...INDEX,
});
const publicGrid = createRoute({
  ...open,
  method: "get",
  path: "/api/public/s/{code}/items/{id}/scrub/{sheet}",
  request: { params: z.object({ code, id, sheet }) },
  ...GRID,
});

/** Cached as the hover preview is: made once, never changed. */
const CACHE = "private, max-age=86400";

async function index(c: Context, db: Kysely<Database>, mediaId: string) {
  const row = await scrubIndexOf(db, mediaId);
  if (row === undefined) throw new ApiError("not_found", "no scrub previews yet");
  const vtt = scrubVtt({
    every: row.every_seconds,
    frames: row.frames,
    width: row.width,
    height: row.height,
  });
  return c.body(vtt, 200, { "content-type": "text/vtt; charset=utf-8", "cache-control": CACHE });
}

async function grid(
  c: Context,
  db: Kysely<Database>,
  store: MediaStore | undefined,
  mediaId: string,
  n: number,
) {
  const s = needStore(store);
  const row = await scrubIndexOf(db, mediaId);
  if (row === undefined || n >= row.sheets) throw new ApiError("not_found", "no such grid");
  return serve(c, s, scrubSheetKey(mediaId, n), "image/jpeg", null);
}

/** The library's routes, for whoever sees the entry (`visibleEntry`). */
export function registerScrubRoutes(
  app: OpenAPIHono,
  db: Kysely<Database>,
  store: MediaStore | undefined,
): void {
  const seen = (c: Context, entryId: string) =>
    visibleEntry(db, { userId: currentPrincipal(c).userId }, entryId);
  app.openapi(libraryIndex, async (c) => {
    const entry = await seen(c, c.req.valid("param").id);
    return index(c, db, entry.media_id);
  });
  app.openapi(libraryGrid, async (c) => {
    const p = c.req.valid("param");
    const entry = await seen(c, p.id);
    return grid(c, db, store, entry.media_id, p.sheet);
  });
}

/** A public link's routes, outside the sign-in guard: each checks its code (`linkEntry`). */
export function registerPublicScrubRoutes(
  app: OpenAPIHono,
  db: Kysely<Database>,
  store: MediaStore | undefined,
): void {
  app.openapi(publicIndex, async (c) => {
    const p = c.req.valid("param");
    const entry = await linkEntry(db, p.code, p.id);
    return index(c, db, entry.media_id);
  });
  app.openapi(publicGrid, async (c) => {
    const p = c.req.valid("param");
    const entry = await linkEntry(db, p.code, p.id);
    return grid(c, db, store, entry.media_id, p.sheet);
  });
}
