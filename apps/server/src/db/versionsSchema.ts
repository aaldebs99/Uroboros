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
