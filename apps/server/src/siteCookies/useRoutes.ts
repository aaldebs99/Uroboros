import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { ApiErrorBody, CookiesOffer, DismissOffersBody, UseCookiesBody } from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { currentPrincipal } from "../api/principal.ts";
import { dismissOffers, listOffers } from "../downloads/cookieOffers.ts";
import type { DownloadContext } from "../downloads/dispatch.ts";
import { need } from "../downloads/routes.ts";
import { useCookies } from "../downloads/withCookies.ts";

const json = <S extends z.ZodType>(schema: S, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const error = (description: string) => json(ApiErrorBody, description);
const body = <S extends z.ZodType>(schema: S) => ({
  body: { required: true, content: { "application/json": { schema } } },
});

const useRoute = createRoute({
  method: "post",
  path: "/api/me/site-cookies/use",
  tags: ["site-cookies"],
  summary:
    "Try one failed or waiting download, or pasted link, of the caller's with their cookies for its site, this once",
  request: body(UseCookiesBody),
  responses: {
    204: { description: "It is tried again, with them" },
    403: error("Called with an API token"),
    404: error("Not one of the caller's"),
    409: error("It isn't waiting or failed, or there are no cookies for its site"),
  },
});

const offersRoute = createRoute({
  method: "get",
  path: "/api/me/site-cookies/offers",
  tags: ["site-cookies"],
  summary: "The caller's failed or waiting downloads and links a toast asks about, oldest first",
  responses: {
    200: json(z.array(CookiesOffer), "What to ask about"),
    403: error("Called with an API token"),
  },
});

const dismissRoute = createRoute({
  method: "post",
  path: "/api/me/site-cookies/offers/dismiss",
  tags: ["site-cookies"],
  summary: "Dismiss the toasts asking about these, on all the caller's devices",
  request: body(DismissOffersBody),
  responses: { 204: { description: "Dismissed" }, 403: error("Called with an API token") },
});

/**
 * Using one's own cookies (docs/downloads.md "Cookies"): under `/api/me/site-cookies`, which an API
 * token never reaches, so only the person themselves, signed in, ever says yes.
 */
export function registerUseCookiesRoutes(
  app: OpenAPIHono,
  db: Kysely<Database>,
  secretsKey: Buffer | null,
  downloads: DownloadContext | undefined,
): void {
  app.openapi(useRoute, async (c) => {
    await useCookies(need(downloads), secretsKey, currentPrincipal(c).userId, c.req.valid("json"));
    return c.body(null, 204);
  });

  app.openapi(offersRoute, async (c) => {
    return c.json(await listOffers(db, secretsKey, currentPrincipal(c).userId), 200);
  });

  app.openapi(dismissRoute, async (c) => {
    await dismissOffers(db, currentPrincipal(c).userId, c.req.valid("json").ids);
    return c.body(null, 204);
  });
}
