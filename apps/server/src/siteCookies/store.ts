import type { SiteCookiesView } from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { open, seal } from "../secrets/seal.ts";

/**
 * People's own cookies (docs/downloads.md "Cookies"): one row per person and site, sealed under
 * `UROBOROS_SECRETS_KEY` as their site logins are. The routes list, save and remove them here; a
 * job opens them through `forJobs.ts`, for a download their owner said yes to.
 */

/** The additional data a site's cookies are sealed with: their owner and their site. */
export function cookiesAad(userId: string, site: string): string {
  return `site-cookies:${userId}:${site}`;
}

interface Row {
  user_id: string;
  site: string;
  cookies_sealed: Buffer;
  saved_at: Date;
  last_used_at: Date | null;
}

/** Whether the row's cookies still open; never the cookies themselves. */
function view(key: Buffer | null, row: Row): SiteCookiesView {
  const readable =
    key !== null && open(key, row.cookies_sealed, cookiesAad(row.user_id, row.site)) !== null;
  return {
    site: row.site,
    state: readable ? "ok" : "unreadable",
    savedAt: row.saved_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
  };
}

const COLUMNS = ["user_id", "site", "cookies_sealed", "saved_at", "last_used_at"] as const;

export async function listCookies(
  db: Kysely<Database>,
  key: Buffer | null,
  userId: string,
): Promise<SiteCookiesView[]> {
  const rows = await db
    .selectFrom("site_cookies")
    .select(COLUMNS)
    .where("user_id", "=", userId)
    .orderBy("site")
    .execute();
  return rows.map((row) => view(key, row));
}

/** Saves the person's cookies for `site` (a cookies file's text), replacing those they had. */
export async function saveCookies(
  db: Kysely<Database>,
  key: Buffer,
  userId: string,
  site: string,
  text: string,
): Promise<SiteCookiesView> {
  const sealed = seal(key, text, cookiesAad(userId, site));
  const row = await db
    .insertInto("site_cookies")
    .values({ user_id: userId, site, cookies_sealed: sealed })
    .onConflict((oc) =>
      oc
        .columns(["user_id", "site"])
        .doUpdateSet({ cookies_sealed: sealed, saved_at: new Date(), last_used_at: null }),
    )
    .returning(COLUMNS)
    .executeTakeFirstOrThrow();
  return view(key, row);
}

/** Removes the person's cookies for `site`; false when there were none. */
export async function deleteCookies(
  db: Kysely<Database>,
  userId: string,
  site: string,
): Promise<boolean> {
  const res = await db
    .deleteFrom("site_cookies")
    .where("user_id", "=", userId)
    .where("site", "=", site)
    .executeTakeFirst();
  return res.numDeletedRows > 0n;
}
