import type { LibrarySort } from "@uroboros/contract";
import { sql, type RawBuilder } from "kysely";
import type { Cursor } from "./cursor.ts";

/** How a sort orders `listLibraryPage`'s rows (`query.ts`), and what its cursor carries. */
export interface SortSpec {
  expr: RawBuilder<unknown>;
  /** What the cursor stores, when the ordered value would lose precision in JSON (timestamps). */
  keyExpr?: RawBuilder<unknown>;
  dir: "asc" | "desc";
  /** Casts a cursor key back for comparison. */
  cast: (key: Cursor["key"]) => RawBuilder<unknown>;
}

export function sortSpec(sort: LibrarySort): SortSpec {
  switch (sort) {
    case "added":
      // A JS Date keeps milliseconds only; the cursor carries Postgres's own microsecond text.
      return {
        expr: sql`e.added_at`,
        keyExpr: sql`e.added_at::text`,
        dir: "desc",
        cast: (k) => sql`${k}::timestamptz`,
      };
    case "uploaded":
      return { expr: sql`coalesce(m.upload_date, '')`, dir: "desc", cast: (k) => sql`${k}::text` };
    case "title":
      return {
        expr: sql`lower(coalesce(ed.title, m.title, m.video_id))`,
        dir: "asc",
        cast: (k) => sql`${k}::text`,
      };
    case "duration":
      return {
        expr: sql`coalesce(m.duration, -1)`,
        dir: "desc",
        cast: (k) => sql`${k}::double precision`,
      };
    case "position":
      // `pos` is the playlist's join: `source_items` or `playlist_items`.
      return { expr: sql`pos.position`, dir: "asc", cast: (k) => sql`${k}::integer` };
    case "relevance":
      // What the places a search matched in add up to (`h`, docs/library.md "Search"), then the
      // newest; the cursor carries both, the time as Postgres's own microsecond text.
      return {
        expr: sql`ROW(h.points, e.added_at)`,
        keyExpr: sql`h.points::text || '|' || e.added_at::text`,
        dir: "desc",
        cast: (k) =>
          sql`ROW(split_part(${k}::text, '|', 1)::integer, split_part(${k}::text, '|', 2)::timestamptz)`,
      };
  }
}
