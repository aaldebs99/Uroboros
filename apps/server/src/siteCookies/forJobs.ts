import { linkSite } from "@uroboros/contract/cookies";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { open } from "../secrets/seal.ts";
import { cookiesAad, listCookies } from "./store.ts";

/** The sites the person has cookies for that open: where a yes could be asked for, or given. */
export async function savedSites(
  db: Kysely<Database>,
  key: Buffer | null | undefined,
  userId: string,
): Promise<Set<string>> {
  if (key == null) return new Set();
  const saved = await listCookies(db, key, userId);
  return new Set(saved.filter((s) => s.state === "ok").map((s) => s.site));
}

/**
 * The person's cookies for `url`'s own site, as a cookies file's text, for a run about to start
 * with them: only ever for a download or a link its owner said yes to (`cookies_ok_at`), which the
 * caller has checked. Notes the time, which Settings shows. Null when they have none that open.
 */
export async function takeCookies(
  db: Kysely<Database>,
  key: Buffer | null | undefined,
  userId: string,
  url: string,
): Promise<string | null> {
  const site = linkSite(url);
  if (key == null || site === null) return null;
  const row = await db
    .selectFrom("site_cookies")
    .select("cookies_sealed")
    .where("user_id", "=", userId)
    .where("site", "=", site)
    .executeTakeFirst();
  if (row === undefined) return null;
  const text = open(key, row.cookies_sealed, cookiesAad(userId, site));
  if (text === null) return null;
  await db
    .updateTable("site_cookies")
    .set({ last_used_at: new Date() })
    .where("user_id", "=", userId)
    .where("site", "=", site)
    .execute();
  return text;
}
