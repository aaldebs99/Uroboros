import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ApiErrorBody,
  CookieSite,
  SiteCookies,
  SiteCookiesBody,
  SiteCookiesView,
} from "@uroboros/contract";
import { cookieSite, readCookiesFile } from "@uroboros/contract/cookies";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { ApiError } from "../api/errors.ts";
import { currentPrincipal } from "../api/principal.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import { deleteCookies, listCookies, saveCookies } from "./store.ts";

const json = <S extends z.ZodType>(schema: S, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const error = (description: string) => json(ApiErrorBody, description);
const siteParams = z.object({
  site: CookieSite.openapi({
    param: { name: "site", in: "path" },
    description: "The site's registered name, such as `youtube.com`",
  }),
});

const listRoute = createRoute({
  method: "get",
  path: "/api/me/site-cookies",
  tags: ["site-cookies"],
  summary: "The sites the caller saved cookies for (never the cookies)",
  responses: {
    200: json(SiteCookies, "Whether cookies can be saved, and the sites saved"),
    403: error("Called with an API token"),
  },
});

const saveRoute = createRoute({
  method: "put",
  path: "/api/me/site-cookies/{site}",
  tags: ["site-cookies"],
  summary: "Save (or replace) the caller's cookies for a site, used only when they say so",
  request: {
    params: siteParams,
    body: { required: true, content: { "application/json": { schema: SiteCookiesBody } } },
  },
  responses: {
    200: json(SiteCookiesView, "The saved site"),
    400: error("Not a site's own name, or no cookies of its in the file"),
    403: error("Called with an API token"),
    409: error("The server has no UROBOROS_SECRETS_KEY to seal them with"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/me/site-cookies/{site}",
  tags: ["site-cookies"],
  summary: "Remove the caller's cookies for a site",
  request: { params: siteParams },
  responses: {
    204: { description: "Removed" },
    403: error("Called with an API token"),
    404: error("No saved cookies for that site"),
  },
});

/**
 * The caller's own cookies for sites (docs/downloads.md "Cookies"). Sealed with `secretsKey`;
 * without one, nothing can be saved and saved ones read as unreadable. Either change tells their
 * open pages, which may be offering them for a download.
 */
export function registerSiteCookieRoutes(
  app: OpenAPIHono,
  db: Kysely<Database>,
  secretsKey: Buffer | null,
): void {
  app.openapi(listRoute, async (c) => {
    const { userId } = currentPrincipal(c);
    const sites = await listCookies(db, secretsKey, userId);
    return c.json({ enabled: secretsKey !== null, sites }, 200);
  });

  app.openapi(saveRoute, async (c) => {
    const { userId } = currentPrincipal(c);
    if (secretsKey === null) {
      throw new ApiError("conflict", "saving cookies needs UROBOROS_SECRETS_KEY on the server");
    }
    const { site } = c.req.valid("param");
    if (cookieSite(site) !== site) {
      throw new ApiError("bad_request", `that site is saved as ${cookieSite(site)}`);
    }
    // Read again here, whatever the caller did: only this site's cookies are ever kept.
    const own = readCookiesFile(c.req.valid("json").cookies).find((s) => s.site === site);
    if (own === undefined) {
      throw new ApiError("bad_request", `no cookies for ${site} in that file, or none still good`);
    }
    const saved = await saveCookies(db, secretsKey, userId, site, own.text);
    await publishDownloadEvent(db, { kind: "requests", userId });
    return c.json(saved, 200);
  });

  app.openapi(deleteRoute, async (c) => {
    const { userId } = currentPrincipal(c);
    if (!(await deleteCookies(db, userId, c.req.valid("param").site))) {
      throw new ApiError("not_found", "no saved cookies for that site");
    }
    await publishDownloadEvent(db, { kind: "requests", userId });
    return c.body(null, 204);
  });
}
