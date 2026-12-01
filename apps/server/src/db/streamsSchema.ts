import type { ColumnType, Generated } from "kysely";

/** The streams tables (docs/streams.md), kept apart from schema.ts for its length. */

type Timestamp = ColumnType<Date, Date | string, Date | string>;
type Created = ColumnType<Date, Date | string | undefined, never>;
/** A JSONB column, written as a JSON string. */
type Json = ColumnType<unknown, string, string>;
/** A `BIGINT` count of bytes: pg reads it as a string. */
type Bytes = ColumnType<string, number | string, number | string>;

export type StreamMode = "live" | "on_demand";
/** `best`, `audio`, or a height the source offers (contract StreamQuality). */
export type StreamQualityColumn = string;
export type StreamRowState = "queued" | "starting" | "running" | "ended" | "stopped" | "failed";
export type StreamViewRowState = "probing" | "upcoming" | "linked" | "failed" | "stopped";

/** `streams`: a pull, shared by a live stream's viewers or one person's video on demand. */
export interface StreamsTable {
  id: Generated<string>;
  stream_key: string;
  mode: StreamMode;
  quality: StreamQualityColumn;
  url: string;
  extractor: string;
  video_id: string;
  title: ColumnType<string | null, string | null | undefined, string | null>;
  channel: ColumnType<string | null, string | null | undefined, string | null>;
  thumbnail_url: ColumnType<string | null, string | null | undefined, string | null>;
  duration: ColumnType<number | null, number | null | undefined, number | null>;
  /** The probe's video info without its formats: what saving the stream will file. */
  info: Json;
  /** streams/plan.ts's StreamPlan. */
  plan: Json;
  /** streams/offers.ts's Offers: what the source offers, from the probe. */
  offers: ColumnType<unknown, string | undefined, string>;
  /**
   * An ad-free Twitch live pull's proxy servers (docs/streams.md "Twitch ads"): its starter's, which
   * everyone joining it uses. Null for every other pull.
   */
  ad_relay_proxies: ColumnType<string[] | null, string[] | null | undefined, string[] | null>;
  started_by: ColumnType<string | null, string | null | undefined, string | null>;
  state: Generated<StreamRowState>;
  wanted_from: Generated<number>;
  target_seconds: Generated<number>;
  error_message: ColumnType<string | null, string | null | undefined, string | null>;
  created_at: Created;
  ended_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  stopped_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}

/** `stream_periods`: a stretch of one run's parts on the stream's timeline. */
export interface StreamPeriodsTable {
  stream_id: string;
  period: number;
  kind: "start" | "restart" | "jump";
  start_s: number;
  first_n: number;
  init_period: number;
  /** Where a start or a jump was asked to begin (null for a restart, and before this was kept). */
  wanted_s: ColumnType<number | null, number | null | undefined, number | null>;
  created_at: Created;
}

/** `stream_segments`: a stored part, in order. */
export interface StreamSegmentsTable {
  stream_id: string;
  n: number;
  period: number;
  start_s: number;
  duration_s: number;
  size_bytes: Bytes;
  stored_at: Created;
  evicted_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}

/** `stream_partials`: a live part's pieces, listed before it is finished (unlogged). */
export interface StreamPartialsTable {
  stream_id: string;
  n: number;
  p: number;
  duration_s: number;
  independent: boolean;
  size_bytes: Bytes;
  /** Defaulted on insert; a piece stored again (a run taking over mid-part) refreshes it. */
  stored_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

/** `stream_views`: one person's stream. */
export interface StreamViewsTable {
  id: Generated<string>;
  user_id: string;
  url: string;
  quality: StreamQualityColumn;
  state: Generated<StreamViewRowState>;
  stream_id: ColumnType<string | null, string | null | undefined, string | null>;
  /** A live switch's pull, until it has a part (docs/streams.md "Switching quality"). */
  next_stream_id: ColumnType<string | null, string | null | undefined, string | null>;
  switch_error: ColumnType<string | null, string | null | undefined, string | null>;
  title: ColumnType<string | null, string | null | undefined, string | null>;
  thumbnail_url: ColumnType<string | null, string | null | undefined, string | null>;
  release_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  error_kind: ColumnType<string | null, string | null | undefined, string | null>;
  error_message: ColumnType<string | null, string | null | undefined, string | null>;
  stderr_tail: Generated<string[]>;
  created_at: Created;
  stopped_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}

/** `stream_view_live`: until when a view counts as watched (unlogged). */
export interface StreamViewLiveTable {
  view_id: string;
  alive_until: Timestamp;
}

/** `stream_live`: which run owns a pull (unlogged). */
export interface StreamLiveTable {
  stream_id: string;
  run_id: string | null;
}

type Nullable<T> = ColumnType<T | null, T | null | undefined, T | null>;
type NullableTime = ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;

export type StreamCheckOutcome =
  | "live"
  | "upcoming"
  | "on_demand"
  | "offline"
  | "not_a_stream"
  | "unsupported"
  | "failed";

/** `stream_checks`: a pasted link checked before it is watched (docs/streams.md#channels). */
export interface StreamChecksTable {
  id: Generated<string>;
  user_id: string;
  url: string;
  video_codecs: Generated<string[]>;
  /** Null while its probe runs. */
  outcome: Nullable<StreamCheckOutcome>;
  title: Nullable<string>;
  thumbnail_url: Nullable<string>;
  release_at: NullableTime;
  /** streamChannels/identity.ts's FoundChannel. */
  channel: ColumnType<unknown, string | null | undefined, string | null>;
  /** The pull to link: streams/link.ts's NewStream without its key and starter. */
  pending: ColumnType<unknown, string | null | undefined, string | null>;
  /** yt-dlp's answer, which the pull loads rather than asking the site again. */
  replay: ColumnType<unknown, string | null | undefined, string | null>;
  error_kind: Nullable<string>;
  error_message: Nullable<string>;
  stderr_tail: Generated<string[]>;
  created_at: Created;
  checked_at: NullableTime;
}

export type ChannelLiveStateColumn = "unknown" | "offline" | "live" | "upcoming";

/** `stream_channels`: a live channel a person saved, checked in the background. */
export interface StreamChannelsTable {
  id: Generated<string>;
  user_id: string;
  channel_key: string;
  aliases: Generated<string[]>;
  site: string;
  name: string;
  live_url: string;
  /** Null: never checked in the background. */
  check_minutes: Nullable<number>;
  notify: Generated<boolean>;
  /** Whether it shows at the top of its person's Library while it is live. */
  show_in_library: Generated<boolean>;
  next_check_at: NullableTime;
  live_state: Generated<ChannelLiveStateColumn>;
  live_video_id: Nullable<string>;
  notified_video_id: Nullable<string>;
  live_title: Nullable<string>;
  /** The site's own address for the live thumbnail, as yt-dlp gave it. */
  live_thumbnail_url: Nullable<string>;
  /** The stored copy's key (`.stream-channels/<id>/live.<ext>`), and when it was fetched. */
  live_thumbnail_key: Nullable<string>;
  live_thumbnail_at: NullableTime;
  live_since: NullableTime;
  release_at: NullableTime;
  last_checked_at: NullableTime;
  failures: Generated<number>;
  last_error_message: Nullable<string>;
  created_at: Created;
}

/** The streams tables, as `Database` (schema.ts) takes them in. */
export interface StreamsTables {
  streams: StreamsTable;
  stream_periods: StreamPeriodsTable;
  stream_segments: StreamSegmentsTable;
  stream_partials: StreamPartialsTable;
  stream_views: StreamViewsTable;
  stream_view_live: StreamViewLiveTable;
  stream_live: StreamLiveTable;
  stream_checks: StreamChecksTable;
  stream_channels: StreamChannelsTable;
}
