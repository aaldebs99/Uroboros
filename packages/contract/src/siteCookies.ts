import { z } from "@hono/zod-openapi";

import type { DownloadErrorKind } from "./downloads.ts";

/**
 * A person's own cookies for a site (docs/downloads.md "Cookies"), which yt-dlp gets for one
 * download at a time, each time they say so, and never otherwise.
 */

/**
 * A site cookies are kept for, by its registered name: "youtube.com". The server refuses any other
 * name of it (`cookieSite`, which stays out of here: its list of the world's domains is large).
 */
export const CookieSite = z
  .string()
  .max(253)
  .regex(/^[a-z\d_](?:[a-z\d._-]*[a-z\d_])?$/)
  .openapi("CookieSite");
export type CookieSite = z.infer<typeof CookieSite>;

/** The most of one site's cookies the server keeps: several times what any site's take. */
export const SITE_COOKIES_MAX_CHARS = 32 * 1024;

/** Saves (or replaces) the caller's cookies for one site: a cookies file, of which only that site's are kept. */
export const SiteCookiesBody = z
  .object({ cookies: z.string().min(1).max(SITE_COOKIES_MAX_CHARS) })
  .openapi("SiteCookiesBody");
export type SiteCookiesBody = z.infer<typeof SiteCookiesBody>;

/**
 * A site the caller saved cookies for. The cookies never come back: `unreadable` means the server
 * can no longer decrypt them (its UROBOROS_SECRETS_KEY changed), so they must be saved again.
 */
export const SiteCookiesView = z
  .object({
    site: z.string(),
    state: z.enum(["ok", "unreadable"]),
    savedAt: z.iso.datetime(),
    /** When a run last used them, at the caller's word; null while none has. */
    lastUsedAt: z.iso.datetime().nullable(),
  })
  .openapi("SiteCookiesView");
export type SiteCookiesView = z.infer<typeof SiteCookiesView>;

/** The caller's saved cookies; `enabled` is false when the server cannot save any (no key). */
export const SiteCookies = z
  .object({ enabled: z.boolean(), sites: z.array(SiteCookiesView) })
  .openapi("SiteCookies");
export type SiteCookies = z.infer<typeof SiteCookies>;

/** Whether being signed in could change how a failure ended; exhaustive, so a new kind says. */
const MAY_HELP: Record<DownloadErrorKind, boolean> = {
  unavailable: true,
  private: true,
  geo_blocked: false,
  age_restricted: true,
  login_required: true,
  login_failed: true,
  rate_limited: true,
  // A site's 403 is filed as this too.
  network: true,
  unsupported_url: false,
  unknown: true,
  invalid_url: false,
  invalid_arguments: false,
  cancelled: false,
  timed_out: false,
  spawn_failed: false,
  invalid_output: false,
  storage: false,
  not_a_feed: false,
};

/** Whether a download that failed this way is offered another try with the person's cookies. */
export const cookiesMayHelp = (kind: DownloadErrorKind): boolean => MAY_HELP[kind];
