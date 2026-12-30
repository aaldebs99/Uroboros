import type { ColumnType } from "kysely";

/** Versions (docs/library.md "Versions"), kept apart from schema.ts. */

/**
 * `entry_versions`: the renditions a library entry played before its current one (its versions),
 * kept to switch back to.
 */
export interface EntryVersionsTable {
  entry_id: string;
  rendition_id: string;
  added_at: ColumnType<Date, Date | string | undefined, never>;
}

/** What tells a rendition's versions apart (`renditions` columns). */
export interface RenditionVersionColumns {
  /** The video's title when this copy was fetched. */
  title: ColumnType<string | null, string | null | undefined, string | null>;
  /** JSONB: the source formats it was fetched from (`SourceFormat[]`, library/fingerprint.ts). */
  source_formats: ColumnType<unknown, string | null | undefined, string | null>;
}
