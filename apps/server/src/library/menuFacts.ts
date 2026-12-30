import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { canRefetch } from "./versions.ts";
import { refetchableAmong } from "./skipRefetch.ts";

/** A library page's row, as far as its tile's ⋮ menu goes. */
interface MenuRow {
  id: string;
  rendition_id: string;
  page_url: string | null;
  extractor: string;
  /** Null once the file's format profile is gone. */
  profile_name: string | null;
  profile_owner: string | null;
}

/** What a tile's ⋮ menu offers beyond the entry's own fields. */
interface MenuFacts {
  webpageUrl: string | null;
  sponsorSegmentsRefetchable: boolean;
  refetchable: boolean;
  playlistIds: string[];
}

/** Each entry's playlists of the caller's (only theirs hold their entries), by entry id. */
async function playlistsOf(
  db: Kysely<Database>,
  userId: string,
  entryIds: readonly string[],
): Promise<Map<string, string[]>> {
  const held = new Map<string, string[]>();
  if (entryIds.length === 0) return held;
  const rows = await db
    .selectFrom("playlist_items")
    .select(["entry_id", "playlist_id"])
    .where("entry_id", "in", entryIds)
    .where("user_id", "=", userId)
    .execute();
  for (const r of rows) held.set(r.entry_id, [...(held.get(r.entry_id) ?? []), r.playlist_id]);
  return held;
}

/**
 * What each tile's ⋮ menu on a library page offers, as the item would say (docs/library.md): Open
 * on original site, Refresh SponsorBlock segments on a file of the caller's own (`own`) that
 * allows it, Refetch on their own video from a site (docs/library.md "Versions"), and the caller's
 * playlists holding each of their own entries (Save to playlist), asked in one query each for the
 * whole page.
 */
export async function menuFactsFor(
  db: Kysely<Database>,
  userId: string,
  rows: readonly MenuRow[],
  own: boolean,
): Promise<(row: MenuRow) => MenuFacts> {
  const [refetchable, playlists] = own
    ? await Promise.all([
        refetchableAmong(
          db,
          rows.map((r) => r.rendition_id),
        ),
        playlistsOf(
          db,
          userId,
          rows.map((r) => r.id),
        ),
      ])
    : [new Set<string>(), new Map<string, string[]>()];
  return (row) => ({
    webpageUrl: row.page_url,
    sponsorSegmentsRefetchable: refetchable.has(row.rendition_id),
    refetchable:
      own &&
      canRefetch(row.extractor, row.page_url, row.profile_name !== null, row.profile_owner, userId),
    playlistIds: playlists.get(row.id) ?? [],
  });
}
