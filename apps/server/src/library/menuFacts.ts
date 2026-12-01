import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { refetchableAmong } from "./skipRefetch.ts";

/** A library page's row, as far as its tile's ⋮ menu goes. */
interface MenuRow {
  rendition_id: string;
  page_url: string | null;
}

/** What a tile's ⋮ menu offers beyond the entry's own fields. */
interface MenuFacts {
  webpageUrl: string | null;
  sponsorSegmentsRefetchable: boolean;
}

/**
 * What each tile's ⋮ menu on a library page offers, as the item would say (docs/library.md): Open
 * on original site, and Refresh SponsorBlock segments on a file of the caller's own (`own`) that
 * allows it, asked in one query for the whole page.
 */
export async function menuFactsFor(
  db: Kysely<Database>,
  rows: readonly MenuRow[],
  own: boolean,
): Promise<(row: MenuRow) => MenuFacts> {
  const refetchable = own
    ? await refetchableAmong(
        db,
        rows.map((r) => r.rendition_id),
      )
    : new Set<string>();
  return (row) => ({
    webpageUrl: row.page_url,
    sponsorSegmentsRefetchable: refetchable.has(row.rendition_id),
  });
}
