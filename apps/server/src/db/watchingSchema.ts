import type { ColumnType, Generated } from "kysely";
import type { StreamMode } from "./streamsSchema.ts";

type Optional<T> = ColumnType<T | null, T | null | undefined, T | null>;

/**
 * `now_playing`: what a person is playing, one row each: the last playback to start on any of their
 * devices (docs/library.md "Mini player"). A library entry, or a stream by its link.
 */
export interface NowPlayingTable {
  user_id: string;
  /** The claim: new each time playback starts. */
  id: Generated<string>;
  device_id: string;
  entry_id: Optional<string>;
  stream_url: Optional<string>;
  stream_mode: Optional<StreamMode>;
  stream_title: Optional<string>;
  stream_thumbnail_url: Optional<string>;
  position_s: number;
  duration_s: Optional<number>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

/** `watch_progress`: where a person is in each video, whichever of its entries they play. */
export interface WatchProgressTable {
  user_id: string;
  media_id: string;
  position_s: number;
  duration_s: number;
  watched: ColumnType<boolean, boolean | undefined, boolean>;
  watched_at: ColumnType<Date, Date | string, Date | string> | null;
  updated_at: ColumnType<Date | string, Date | string | undefined, Date | string>;
}
