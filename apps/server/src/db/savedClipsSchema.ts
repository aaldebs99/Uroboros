import type { ColumnType, Generated } from "kysely";

type Created = ColumnType<Date, Date | string | undefined, never>;
type Defaulted<T> = ColumnType<T, T | undefined, T>;

/**
 * `saved_clips`: a range of a video in the person's own library, kept to open again from
 * Library › Clips (docs/sharing.md#clips). A bookmark, not a file; `name` is the clip's own, null
 * showing the video's title.
 */
export interface SavedClipsTable {
  id: Generated<string>;
  user_id: string;
  entry_id: string;
  clip_start: number;
  clip_end: number;
  name: string | null;
  created_at: Created;
  updated_at: Defaulted<Date | string>;
}
