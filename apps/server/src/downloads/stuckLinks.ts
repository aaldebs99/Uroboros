import type { DownloadRequest } from "@uroboros/contract";
import { sql, type Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { listOffers } from "./cookieOffers.ts";
import { toRequest } from "./requests.ts";

/**
 * The person's pasted links that never became a download (docs/downloads.md "Flow"), for the
 * Downloads page to list beside those that did, newest first: failed as they were looked at, waiting
 * out their site's rate limit to be, or looked at again with their cookies. For a day from when they
 * were pasted, as a preview is kept, and for as long as a toast still asks about one (`listOffers`: not
 * once they removed those cookies or turned such toasts off, when nothing would ever end it).
 */
export async function listStuckLinks(
  db: Kysely<Database>,
  key: Buffer | null,
  userId: string,
): Promise<DownloadRequest[]> {
  const asked = (await listOffers(db, key, userId))
    .filter((o) => o.kind === "request")
    .map((o) => o.id);
  const rows = await db
    .selectFrom("download_requests")
    .selectAll()
    .where("user_id", "=", userId)
    .where("intent", "=", "download")
    .where((eb) =>
      eb.or([
        eb("state", "=", "failed"),
        eb.and([
          eb("state", "=", "probing"),
          eb.or([eb("error_kind", "=", "rate_limited"), eb("cookies_ok_at", "is not", null)]),
        ]),
      ]),
    )
    .where((eb) =>
      eb.or([
        eb("created_at", ">", sql<Date>`now() - interval '1 day'`),
        ...(asked.length === 0 ? [] : [eb("id", "in", asked)]),
        // Still under way, however long its site has them wait.
        eb("state", "=", "probing"),
      ]),
    )
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .execute();
  return rows.map(toRequest);
}
