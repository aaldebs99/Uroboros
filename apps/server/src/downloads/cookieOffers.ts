import type { CookiesOffer, DownloadErrorKind } from "@uroboros/contract";
import { linkSite } from "@uroboros/contract/cookies";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { getPrefs } from "../push/prefs.ts";
import { savedSites } from "../siteCookies/forJobs.ts";
import { publishDownloadEvents } from "./events.ts";
import { isOwnRevision, mayHaveCookies } from "./ownCopy.ts";
import { cookiesFit } from "./withCookies.ts";

/**
 * Offering a person their own cookies (docs/downloads.md "Cookies", docs/push.md#asking): when a
 * download or pasted link of theirs fails, or starts waiting out a rate limit, and they saved some
 * for its site, a toast asks, on all their devices, until they answer or dismiss it
 * (`cookies_offered_at`). Never after a try that had them: asking again would only wear at the
 * account. The Downloads page has the same way on, toast or not.
 */

/** The most toasts' worth a page is told of: more fold into one anyway. */
const MOST = 100;

interface Failed {
  id: string;
  user_id: string;
  url: string;
  state: string;
  error_kind: string | null;
  retry_at: Date | null;
}

/** Those of `rows` whose person has cookies for its site that open. */
async function helped<R extends Pick<Failed, "user_id" | "url">>(
  db: Kysely<Database>,
  key: Buffer | null,
  rows: readonly R[],
): Promise<R[]> {
  const sites = new Map<string, Set<string>>();
  for (const userId of new Set(rows.map((r) => r.user_id))) {
    sites.set(userId, await savedSites(db, key, userId));
  }
  return rows.filter((r) => {
    const site = linkSite(r.url);
    return site !== null && sites.get(r.user_id)?.has(site) === true;
  });
}

const tell = (db: Kysely<Database>, rows: readonly { user_id: string }[]) =>
  publishDownloadEvents(
    db,
    [...new Set(rows.map((r) => r.user_id))].map((userId) => ({ kind: "requests", userId })),
  );

/** Offers cookies for those of these downloads, just failed or starting to wait, that they fit. */
export async function offerForDownloads(
  db: Kysely<Database>,
  key: Buffer | null,
  ids: readonly string[],
): Promise<void> {
  if (key === null || ids.length === 0) return;
  const rows = await db
    .selectFrom("downloads")
    .select([
      "id",
      "user_id",
      "url",
      "state",
      "error_kind",
      "retry_at",
      "profile_revision",
      "version_for_entry_id",
      "upgrade_of_rendition_id",
    ])
    .where("id", "in", ids)
    .execute();
  const fit = await helped(
    db,
    key,
    // One of a person's own had them, and got no further.
    rows.filter(
      (r) => mayHaveCookies(r) && cookiesFit(r, "queued") && !isOwnRevision(r.profile_revision),
    ),
  );
  if (fit.length === 0) return;
  await db
    .updateTable("downloads")
    .set({ cookies_offered_at: new Date() })
    .where(
      "id",
      "in",
      fit.map((r) => r.id),
    )
    .execute();
  await tell(db, fit);
}

/** Offers cookies for a pasted link, just failed or starting to wait, when they fit. */
export async function offerForRequest(
  db: Kysely<Database>,
  key: Buffer | null,
  id: string,
): Promise<void> {
  if (key === null) return;
  const row = await db
    .selectFrom("download_requests")
    .select(["id", "user_id", "url", "state", "error_kind", "retry_at"])
    .where("id", "=", id)
    .where("intent", "=", "download")
    .where("cookies_ok_at", "is", null)
    .executeTakeFirst();
  if (row === undefined || !cookiesFit(row, "probing")) return;
  if ((await helped(db, key, [row])).length === 0) return;
  await db
    .updateTable("download_requests")
    .set({ cookies_offered_at: new Date() })
    .where("id", "=", id)
    .execute();
  await tell(db, [row]);
}

/** The person's open offers, the oldest first; none while they have these toasts off. */
export async function listOffers(
  db: Kysely<Database>,
  key: Buffer | null,
  userId: string,
): Promise<CookiesOffer[]> {
  const columns = ["id", "user_id", "url", "title", "state", "error_kind", "retry_at"] as const;
  const open = async (table: "downloads" | "download_requests") =>
    db
      .selectFrom(table)
      .select([...columns, "cookies_offered_at"])
      .where("user_id", "=", userId)
      .where("cookies_offered_at", "is not", null)
      // Those that went through by themselves since would crowd out what still asks.
      .where((eb) => eb.or([eb("state", "=", "failed"), eb("error_kind", "=", "rate_limited")]))
      .where("state", "in", ["failed", table === "downloads" ? "queued" : "probing"])
      .orderBy("cookies_offered_at")
      // Cut to MOST only below: those for a site whose cookies are gone would crowd out the rest.
      .execute();
  const rows = [
    ...(await open("downloads")).map((r) => ({ ...r, kind: "download" as const })),
    ...(await open("download_requests")).map((r) => ({ ...r, kind: "request" as const })),
  ];
  if (rows.length === 0 || !(await getPrefs(db, userId)).toast.cookies) return [];
  const fit = rows.filter((r) => cookiesFit(r, r.kind === "download" ? "queued" : "probing"));
  return (await helped(db, key, fit))
    .sort((a, b) => Number(a.cookies_offered_at) - Number(b.cookies_offered_at))
    .slice(0, MOST)
    .map((r) => ({
      kind: r.kind,
      id: r.id,
      title: r.title ?? r.url,
      site: linkSite(r.url) ?? r.url,
      errorKind: r.error_kind as DownloadErrorKind,
      waiting: r.state !== "failed",
    }));
}

/** Takes the person's toasts about these down, on every device of theirs. */
export async function dismissOffers(
  db: Kysely<Database>,
  userId: string,
  ids: readonly string[],
): Promise<void> {
  for (const table of ["downloads", "download_requests"] as const) {
    await db
      .updateTable(table)
      .set({ cookies_offered_at: null })
      .where("user_id", "=", userId)
      .where("id", "in", ids)
      .execute();
  }
  await tell(db, [{ user_id: userId }]);
}
