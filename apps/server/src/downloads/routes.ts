import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ApiErrorBody,
  CancelledBatch,
  Download,
  DownloadBatch,
  DownloadRequest,
  NewDownloadBody,
  NewSearchBody,
  QueueSelectionBody,
  QueueSelectionResult,
  ReadyPreview,
  SelectionBody,
} from "@uroboros/contract";
import { ApiError } from "../api/errors.ts";
import { currentPrincipal } from "../api/principal.ts";
import { requireAdmin } from "../auth/guard.ts";
import { cancelBatch, discardRequest, listBatches } from "./batches.ts";
import {
  cancelDownload,
  confirmDownload,
  retryDownload,
  type DownloadContext,
} from "./dispatch.ts";
import {
  createRequest,
  findRequest,
  queueSelection,
  toRequest,
  youtubeSearchUrl,
} from "./requests.ts";
import { listWaiting, stopRecording } from "./live.ts";
import { listReady, saveSelection } from "./ready.ts";
import { dismissSizeToast } from "./sizeToast.ts";
import { listStuckLinks } from "./stuckLinks.ts";
import { downloadRows, toDownloads } from "./serialize.ts";
import { needStore, serve } from "./libraryRoutes.ts";
import type { MediaStore } from "../storage/index.ts";

const json = <S extends z.ZodType>(schema: S, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const error = (description: string) => json(ApiErrorBody, description);
const body = <S extends z.ZodType>(schema: S) => ({
  body: { required: true, content: { "application/json": { schema } } },
});
const idParams = z.object({ id: z.uuid().openapi({ param: { name: "id", in: "path" } }) });
export const allQuery = z.object({
  all: z
    .enum(["true", "false"])
    .optional()
    .openapi({ param: { name: "all", in: "query" }, description: "Everyone's (admins only)" }),
});

const createRequestRoute = createRoute({
  method: "post",
  path: "/api/downloads",
  tags: ["downloads"],
  summary: "Download a link: a worker probes it; a playlist or channel comes back as a preview",
  request: body(NewDownloadBody),
  responses: {
    202: json(DownloadRequest, "Probing"),
    400: error("Not an http(s) URL, or no such profile"),
  },
});

const searchRoute = createRoute({
  method: "post",
  path: "/api/downloads/search",
  tags: ["downloads"],
  summary: "Search YouTube: a worker lists the top videos as a preview to download them from",
  request: body(NewSearchBody),
  responses: {
    202: json(DownloadRequest, "Searching"),
    400: error("An empty or overlong search, or one with control characters"),
  },
});

const getRequestRoute = createRoute({
  method: "get",
  path: "/api/downloads/requests/{id}",
  tags: ["downloads"],
  summary: "A pasted link: probing, its preview, or why it failed",
  request: { params: idParams },
  responses: { 200: json(DownloadRequest, "The request"), 404: error("No such request") },
});

const discardRoute = createRoute({
  method: "delete",
  path: "/api/downloads/requests/{id}",
  tags: ["downloads"],
  summary:
    "Discard a pasted playlist or channel still waiting for its pick, or a live link waiting for its broadcast to end, queueing nothing; or remove a link that failed",
  request: { params: idParams },
  responses: {
    204: { description: "Discarded" },
    404: error("No such request"),
    409: error("The request is waiting for neither, and hasn't failed"),
  },
});

const waitingRoute = createRoute({
  method: "get",
  path: "/api/downloads/broadcasts",
  tags: ["downloads"],
  summary:
    "The caller's live links that can't be fetched from their start, waiting for their broadcasts to end to download their VODs, newest first",
  responses: { 200: json(z.array(DownloadRequest), "Live links waiting") },
});

const linksRoute = createRoute({
  method: "get",
  path: "/api/downloads/links",
  tags: ["downloads"],
  summary:
    "The caller's pasted links that failed as they were looked at, wait out a rate limit to be, or are looked at again with their cookies, newest first (failed ones for a day)",
  responses: { 200: json(z.array(DownloadRequest), "Links that are no download yet") },
});

const batchesRoute = createRoute({
  method: "get",
  path: "/api/downloads/batches",
  tags: ["downloads"],
  summary:
    "The caller's queued playlists and channels with videos still queued or downloading, newest first",
  responses: { 200: json(z.array(DownloadBatch), "Playlists still downloading") },
});

const cancelBatchRoute = createRoute({
  method: "post",
  path: "/api/downloads/requests/{id}/cancel",
  tags: ["downloads"],
  summary: "Cancel every video of a queued playlist or channel still queued or downloading",
  request: { params: idParams },
  responses: {
    200: json(CancelledBatch, "Cancelled"),
    404: error("No such request"),
    409: error("The request is not a queued playlist"),
  },
});

const readyRoute = createRoute({
  method: "get",
  path: "/api/downloads/requests",
  tags: ["downloads"],
  summary:
    "The caller's pasted playlists and channels whose previews wait for a pick (a day from when each was ready), newest first",
  responses: { 200: json(z.array(ReadyPreview), "Previews waiting for a pick") },
});

const selectionRoute = createRoute({
  method: "put",
  path: "/api/downloads/requests/{id}/selection",
  tags: ["downloads"],
  summary: "Keep the entries picked so far in a preview, while it waits for the pick",
  request: { params: idParams, ...body(SelectionBody) },
  responses: {
    204: { description: "Kept" },
    400: error("An entry that is not in the preview"),
    404: error("No such request, or its preview expired"),
    409: error("The request has no preview"),
  },
});

const queueRoute = createRoute({
  method: "post",
  path: "/api/downloads/requests/{id}/queue",
  tags: ["downloads"],
  summary: "Queue the ticked entries of a playlist or channel preview",
  request: { params: idParams, ...body(QueueSelectionBody) },
  responses: {
    200: json(QueueSelectionResult, "Queued"),
    400: error("An entry that is not in the preview"),
    403: error("useCookies with an API token"),
    404: error("No such request"),
    409: error("The request has no preview to queue, or useCookies and it was listed without them"),
  },
});

const listQuery = allQuery.extend({
  active: z
    .enum(["true", "false"])
    .optional()
    .openapi({ param: { name: "active", in: "query" }, description: "Only queued and running" }),
});

const listRoute = createRoute({
  method: "get",
  path: "/api/downloads",
  tags: ["downloads"],
  summary:
    "The caller's downloads (everyone's with all=true, admins only), active first; active=true: only those",
  request: { query: listQuery },
  responses: { 200: json(z.array(Download), "Downloads"), 403: error("all=true needs an admin") },
});

const cancelRoute = createRoute({
  method: "post",
  path: "/api/downloads/{id}/cancel",
  tags: ["downloads"],
  summary: "Cancel a download; a fetch others still wait on keeps going",
  request: { params: idParams },
  responses: {
    204: { description: "Cancelled" },
    404: error("No such download"),
    409: error("Not active"),
  },
});

const thumbnailRoute = createRoute({
  method: "get",
  path: "/api/downloads/{id}/thumbnail",
  tags: ["downloads"],
  summary: "The thumbnail of a download's video, there from soon after its fetch begins",
  request: { params: idParams },
  responses: {
    200: {
      description: "The image",
      content: { "image/jpeg": { schema: z.string().openapi({ format: "binary" }) } },
    },
    404: error("No such download, or no thumbnail yet"),
  },
});

const stopRoute = createRoute({
  method: "post",
  path: "/api/downloads/{id}/stop",
  tags: ["downloads"],
  summary:
    "Stop a live broadcast's recording early, keeping what it has: filed as if the broadcast had ended, for everyone waiting on it",
  request: { params: idParams },
  responses: {
    204: { description: "Stopping; the download finishes with what it has" },
    404: error("No such download"),
    409: error("Not recording a live broadcast"),
  },
});

const retryRoute = createRoute({
  method: "post",
  path: "/api/downloads/{id}/retry",
  tags: ["downloads"],
  summary: "Queue a failed or cancelled download again",
  request: { params: idParams },
  responses: {
    204: { description: "Queued again" },
    404: error("No such download"),
    409: error("Not failed or cancelled, or already being downloaded"),
  },
});

const confirmRoute = createRoute({
  method: "post",
  path: "/api/downloads/{id}/confirm",
  tags: ["downloads"],
  summary: 'Let a download held for its size go ahead (docs/downloads.md "Large downloads")',
  request: { params: idParams },
  responses: {
    204: { description: "Confirmed; it is queued to be fetched" },
    404: error("No such download"),
    409: error("Not waiting for an OK"),
  },
});

const dismissRoute = createRoute({
  method: "post",
  path: "/api/downloads/{id}/dismiss",
  tags: ["downloads"],
  summary: "Dismiss the toast asking about the caller's large download, on all their devices",
  request: { params: idParams },
  responses: {
    204: { description: "Dismissed; the download still waits for an OK" },
    404: error("No such download"),
  },
});

/** Downloads need queues; `gen` and tests without them get 503 `unavailable`. */
export function need(ctx: DownloadContext | undefined): DownloadContext {
  if (ctx === undefined) throw new ApiError("unavailable", "downloads are not available");
  return ctx;
}

/** The key people's cookies open with: without one there are none to use. */
function needKey(secretsKey: Buffer | null): Buffer {
  if (secretsKey === null) throw new ApiError("conflict", "saved cookies are off on this server");
  return secretsKey;
}

export function registerDownloadRoutes(
  app: OpenAPIHono,
  ctx: DownloadContext | undefined,
  store: MediaStore | undefined,
  secretsKey: Buffer | null,
): void {
  app.openapi(createRequestRoute, async (c) => {
    const req = await createRequest(need(ctx), currentPrincipal(c).userId, c.req.valid("json"));
    return c.json(req, 202);
  });

  app.openapi(searchRoute, async (c) => {
    const req = await createRequest(need(ctx), currentPrincipal(c).userId, {
      url: youtubeSearchUrl(c.req.valid("json").query),
      intent: "search",
    });
    return c.json(req, 202);
  });

  app.openapi(getRequestRoute, async (c) => {
    const row = await findRequest(need(ctx).db, currentPrincipal(c), c.req.valid("param").id);
    return c.json(toRequest(row), 200);
  });

  app.openapi(discardRoute, async (c) => {
    await discardRequest(need(ctx).db, currentPrincipal(c).userId, c.req.valid("param").id);
    return c.body(null, 204);
  });

  app.openapi(linksRoute, async (c) => {
    const { userId } = currentPrincipal(c);
    return c.json(await listStuckLinks(need(ctx).db, secretsKey, userId), 200);
  });

  app.openapi(batchesRoute, async (c) => {
    return c.json(await listBatches(need(ctx).db, currentPrincipal(c).userId), 200);
  });

  app.openapi(cancelBatchRoute, async (c) => {
    const result = await cancelBatch(
      need(ctx),
      currentPrincipal(c).userId,
      c.req.valid("param").id,
    );
    return c.json(result, 200);
  });

  app.openapi(readyRoute, async (c) => {
    return c.json(await listReady(need(ctx).db, currentPrincipal(c).userId), 200);
  });

  app.openapi(waitingRoute, async (c) => {
    return c.json(await listWaiting(need(ctx).db, currentPrincipal(c).userId), 200);
  });

  app.openapi(selectionRoute, async (c) => {
    await saveSelection(
      need(ctx).db,
      currentPrincipal(c),
      c.req.valid("param").id,
      c.req.valid("json").entryIds,
    );
    return c.body(null, 204);
  });

  app.openapi(queueRoute, async (c) => {
    const principal = currentPrincipal(c);
    const { entryIds, useCookies } = c.req.valid("json");
    if (useCookies && principal.via !== "session") {
      throw new ApiError("forbidden", "only you can use your cookies: sign in in the browser");
    }
    const result = await queueSelection(
      need(ctx),
      principal,
      c.req.valid("param").id,
      entryIds,
      useCookies ? needKey(secretsKey) : null,
    );
    return c.json(result, 200);
  });

  app.openapi(listRoute, async (c) => {
    const d = need(ctx);
    const principal = currentPrincipal(c);
    const query = c.req.valid("query");
    const all = query.all === "true";
    if (all) requireAdmin(principal);
    const rows = await downloadRows(d.db, {
      userId: all ? null : principal.userId,
      active: query.active === "true",
    });
    return c.json(await toDownloads(d, rows), 200);
  });

  app.openapi(thumbnailRoute, async (c) => {
    const [row] = await downloadRows(need(ctx).db, {
      userId: currentPrincipal(c).userId,
      ids: [c.req.valid("param").id],
    });
    if (row === undefined || row.thumbnail_key === null) {
      throw new ApiError("not_found", "no thumbnail");
    }
    return serve(c, needStore(store), row.thumbnail_key, "image/jpeg", null);
  });

  app.openapi(cancelRoute, async (c) => {
    await cancelDownload(need(ctx), currentPrincipal(c), c.req.valid("param").id);
    return c.body(null, 204);
  });

  app.openapi(stopRoute, async (c) => {
    await stopRecording(need(ctx), currentPrincipal(c), c.req.valid("param").id);
    return c.body(null, 204);
  });

  app.openapi(retryRoute, async (c) => {
    await retryDownload(need(ctx), currentPrincipal(c), c.req.valid("param").id);
    return c.body(null, 204);
  });

  app.openapi(confirmRoute, async (c) => {
    await confirmDownload(need(ctx), currentPrincipal(c), c.req.valid("param").id);
    return c.body(null, 204);
  });

  app.openapi(dismissRoute, async (c) => {
    await dismissSizeToast(need(ctx).db, currentPrincipal(c).userId, c.req.valid("param").id);
    return c.body(null, 204);
  });
}
