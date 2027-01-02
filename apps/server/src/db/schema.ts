import type { SponsorBlockLabel } from "@uroboros/contract";
import type { ColumnType, Generated } from "kysely";
import type {
  ApiTokensTable,
  AuthLoginsTable,
  AuthSessionsTable,
  OidcGrantsTable,
} from "./authSchema.ts";
import type {
  DownloadProgressTable,
  JobLimitsTable,
  JobsTable,
  SigninFailuresTable,
} from "./jobsSchema.ts";
import type {
  PlaybackLiveTable,
  PlaybackSegmentsTable,
  PlaybackSessionsTable,
  RenditionKeyframesTable,
} from "./playbackSchema.ts";
import type { CaptionSegmentsTable, SubtitlesTable } from "./captionsSchema.ts";
import type { StreamsTables } from "./streamsSchema.ts";
import type { ExportsTable } from "./exportsSchema.ts";
import type {
  FormatProfilesTable,
  HiddenProfilesTable,
  UserDefaultProfilesTable,
} from "./profilesSchema.ts";
import type { NoticesTable } from "./noticesSchema.ts";
import type { PushDevicesTable, PushDeviceTombstonesTable, VapidKeysTable } from "./pushSchema.ts";
import type { HiddenChannelsTable, UserPreferencesTable } from "./preferencesSchema.ts";
import type { ReplicasTable } from "./healthSchema.ts";
import type { RateLimitEventsTable, SiteCooldownsTable } from "./rateLimitsSchema.ts";
import type { TaskEventsTable } from "./taskEventsSchema.ts";
import type { EntryVersionsTable, RenditionVersionColumns } from "./versionsSchema.ts";
import type { MediaEditsTable } from "./editsSchema.ts";
import type { SiteCookiesTable } from "./siteCookiesSchema.ts";
import type { SaveLinksTable } from "./saveLinksSchema.ts";
import type { NowPlayingTable, WatchProgressTable } from "./watchingSchema.ts";
import type { SavedClipsTable } from "./savedClipsSchema.ts";
import type { WebsubTopicsTable } from "./websubSchema.ts";
import type { GroupMembersTable, GroupsTable } from "./groupsSchema.ts";
import type {
  ClipSharesTable,
  NotificationPrefsTable,
  SharePeopleTable,
  SharesTable,
} from "./sharingSchema.ts";
import type { UploadPartsTable, UploadsTable } from "./uploadsSchema.ts";

export type { ShareMode, SharesTable } from "./sharingSchema.ts";
export type { FormatProfilesTable } from "./profilesSchema.ts";

export type { PlaybackSessionEncoder, PlaybackState } from "./playbackSchema.ts";

/** A `TIMESTAMPTZ`: read as a `Date`, written as a `Date` or an ISO string. */
type Timestamp = ColumnType<Date, Date | string, Date | string>;

/** A stored file's size, a nullable `BIGINT` (pg reads it as a string); null until measured. */
export type FileBytes = ColumnType<string | null, number | null | undefined, number | null>;

/** `users`: an account, local (username + password hash) or SSO (OIDC issuer + subject). */
export interface UsersTable {
  id: Generated<string>;
  username: string | null;
  display_name: string;
  email: string | null;
  role: "admin" | "member";
  password_hash: string | null;
  oidc_issuer: string | null;
  oidc_subject: string | null;
  groups: ColumnType<string[], string[] | string | undefined, string[] | string>;
  bootstrap: ColumnType<boolean, boolean | undefined, boolean>;
  disabled_at: Timestamp | null;
  revoked_at: Timestamp | null;
  claims_synced_at: Timestamp | null;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  last_login_at: Timestamp | null;
}

type Created = ColumnType<Date, Date | string | undefined, never>;
type Defaulted<T> = ColumnType<T, T | undefined, T>;
/** A JSONB column: read parsed, written as JSON text. */
type Json<T> = ColumnType<T, string, string>;

/** `media`: one video, by extractor and id, shared by every user. */
export interface MediaTable {
  id: Generated<string>;
  extractor: string;
  video_id: string;
  title: string | null;
  channel: string | null;
  channel_id: string | null;
  uploader: string | null;
  upload_date: string | null;
  duration: number | null;
  description: string | null;
  webpage_url: string | null;
  thumbnail_key: string | null;
  info_key: string | null;
  /** The hover preview clip, once made (docs/library.md "Hover previews"). */
  preview_key: string | null;
  /** The three files' sizes; null until measured (docs/library.md "Stats"). */
  thumbnail_bytes: FileBytes;
  info_bytes: FileBytes;
  preview_bytes: FileBytes;
  /** When making the preview failed for good. */
  preview_failed_at: Timestamp | null;
  /** When making its scrub previews failed for good (docs/library.md "Scrub previews"). */
  scrub_failed_at: Timestamp | null;
  /** Who uploaded it, for an uploaded video (docs/uploads.md). */
  uploaded_by: string | null;
  chapters: ColumnType<unknown, string | undefined, string>;
  created_at: Created;
  updated_at: Defaulted<Date | string>;
}

/** `renditions`: one stored file per media, profile and profile revision. */
export interface RenditionsTable extends RenditionVersionColumns {
  id: Generated<string>;
  media_id: string;
  /** Null once the profile is gone (its owner's account deleted); the reaper sweeps the file. */
  profile_id: string | null;
  profile_revision: string;
  storage_key: string;
  /** BIGINT: pg returns it as a string. */
  size_bytes: ColumnType<string, number | string, number | string>;
  container: string | null;
  video_codec: string | null;
  audio_codec: string | null;
  width: number | null;
  height: number | null;
  duration: number | null;
  /** RFC 6381 codec strings (docs/transcoding.md). */
  video_codecs: string | null;
  audio_codecs: string | null;
  /** JSONB: every category's SponsorBlock segments (`StoredSegment[]`, library/sponsorSegments.ts). */
  skip_segments: ColumnType<unknown, string | undefined, string>;
  /** SponsorBlock's highlight, in seconds on the file's timeline; null when it has none. */
  sponsor_highlight: ColumnType<number | null, number | null | undefined, number | null>;
  /** SponsorBlock's whole-video label (`SponsorBlockLabel`); null when it has none. */
  sponsor_label: SponsorBlockLabel | null;
  /**
   * When a quiet SponsorBlock refresh was last asked for: by its owner's opening it (once an hour at
   * most) or by the leader's daily re-check of new videos (sponsorblock/recheck.ts).
   */
  skips_refreshed_at: Timestamp | null;
  orphaned_at: Timestamp | null;
  created_at: Created;
}

/** `library_entries`: a user's view onto a rendition. */
export interface LibraryEntriesTable {
  id: Generated<string>;
  user_id: string;
  media_id: string;
  rendition_id: string;
  subscription_id: string | null;
  kept: Defaulted<boolean>;
  added_at: Created;
}

/** One listing a subscription follows; `primedAt` is set by that feed's first check. */
export interface FeedJson {
  name: string;
  url: string;
  primedAt?: string | null;
}

/** `subscriptions`: a person following a channel's tabs or a playlist (docs/automation.md). */
export interface SubscriptionsTable {
  id: Generated<string>;
  user_id: string;
  kind: "channel" | "playlist";
  extractor: string;
  source_id: string;
  title: string | null;
  url: string;
  feeds: Json<FeedJson[]>;
  tabs: Json<FeedJson[]>;
  profile_id: string;
  /** Every this many minutes, or null when the subscription checks on a cron. */
  interval_minutes: number | null;
  /** A 5-field cron in `cron_tz`, or null when it checks on an interval. */
  cron: string | null;
  cron_tz: string | null;
  enabled: Defaulted<boolean>;
  /** When the next scheduled check is due; null while paused. */
  next_check_at: Timestamp | null;
  notify: Defaulted<boolean>;
  auto_download: Defaulted<boolean>;
  title_include: string | null;
  title_exclude: string | null;
  min_duration_s: number | null;
  max_duration_s: number | null;
  /** DATE: pg returns it as a Date at local midnight; write "YYYY-MM-DD". */
  uploaded_after: ColumnType<Date | null, string | null | undefined, string | null>;
  exclude_shorts: Defaulted<boolean>;
  exclude_live: Defaulted<boolean>;
  delay_hours: Defaulted<number>;
  backfill: "none" | "newest" | "all";
  backfill_count: number | null;
  keep_last: number | null;
  delete_watched_after_days: number | null;
  last_checked_at: Timestamp | null;
  last_error_kind: string | null;
  last_error_message: string | null;
  failures: Defaulted<number>;
  lease_until: Timestamp | null;
  warning: string | null;
  filters_changed_at: Defaulted<Date | string>;
  /** It checks by WebSub push from YouTube, `interval_minutes` its backup (docs/automation.md#checks). */
  push: Defaulted<boolean>;
  /** When its last full listing ran; null when one is wanted (never yet, a push, Check now). */
  listed_at: Timestamp | null;
  created_at: Created;
  updated_at: Defaulted<Date | string>;
}

export type ItemOutcomeValue = "queued" | "new" | "filtered" | "existing" | "waiting";

/** `subscription_items`: what a subscription has seen, and what became of it. */
export interface SubscriptionItemsTable {
  subscription_id: string;
  extractor: string;
  video_id: string;
  title: string | null;
  url: string;
  seen_at: Defaulted<Date | string>;
  outcome: ItemOutcomeValue;
  reason: string | null;
  due_at: Timestamp | null;
  download_id: string | null;
  backfill: Defaulted<boolean>;
}

/** `storage_trash`: keys whose rows are gone and whose files are still to delete. */
export interface StorageTrashTable {
  key: string;
  added_at: Created;
}

export type RequestStateValue = "probing" | "choosing" | "queued" | "failed" | "waiting";
export type DownloadStateValue = "queued" | "running" | "done" | "failed" | "cancelled";

/** `download_requests`: a pasted link, probed, then previewed when it is a playlist or channel. */
export interface DownloadRequestsTable {
  id: Generated<string>;
  user_id: string;
  url: string;
  profile_id: string;
  intent: Defaulted<"download" | "subscribe" | "search">;
  state: Defaulted<RequestStateValue>;
  kind: "video" | "playlist" | "channel" | null;
  title: string | null;
  entries: ColumnType<unknown, string | undefined, string>;
  error_kind: string | null;
  error_message: string | null;
  /** A failed probe's last stderr lines from yt-dlp, redacted. */
  stderr_tail: Defaulted<string[]>;
  retry_at: Timestamp | null;
  source_extractor: string | null;
  source_id: string | null;
  /** The entries picked in the preview so far; null until the person changes anything. */
  selected: string[] | null;
  created_at: Created;
  expires_at: Defaulted<Date | string>;
  noticed_at: Timestamp | null;
  /** How many of its videos were ready when its person was last told of it. */
  ready_told: Defaulted<number>;
  /** A live link waiting for its broadcast to end (docs/downloads.md "Live links"): when it began. */
  live_since: Timestamp | null;
  /** Its person said yes to their cookies for it (docs/downloads.md "Cookies"). */
  cookies_ok_at: Timestamp | null;
  /** The toast offering them is open (docs/push.md#asking). */
  cookies_offered_at: Timestamp | null;
}

/** `downloads`: one video a user asked for, waiting on a shared fetch. */
export interface DownloadsTable {
  id: Generated<string>;
  user_id: string;
  request_id: string | null;
  profile_id: string;
  profile_revision: string;
  args: Json<unknown>;
  extractor: string;
  video_id: string;
  url: string;
  title: string | null;
  fetch_key: string;
  state: Defaulted<DownloadStateValue>;
  dispatched_at: Timestamp | null;
  rendition_id: string | null;
  error_kind: string | null;
  error_message: string | null;
  stderr_tail: Defaulted<string[]>;
  attempts: Defaulted<number>;
  retry_at: Timestamp | null;
  priority: Defaulted<number>;
  subscription_id: string | null;
  created_at: Created;
  started_at: Timestamp | null;
  finished_at: Timestamp | null;
  /** Held for its owner's OK (docs/downloads.md "Large downloads"): yt-dlp's estimate, and when. */
  size_held_bytes: FileBytes;
  size_held_at: Timestamp | null;
  /** When its owner dismissed the toast asking about a hold; a hold since then asks anew. */
  size_toast_dismissed_at: Timestamp | null;
  /** Its owner said yes to a large download: no fetch for it holds again. */
  size_ok_at: Timestamp | null;
  /** A subscription's new video whose "New from" notice is still to go out once it settles. */
  announce: Defaulted<boolean>;
  /** Held since then for its broadcast to end, its recording having failed (docs/downloads.md "Live links"). */
  end_wait_since: Timestamp | null;
  /** Its owner said yes to their cookies for it (docs/downloads.md "Cookies"). */
  cookies_ok_at: Timestamp | null;
  /** The toast offering them is open (docs/push.md#asking). */
  cookies_offered_at: Timestamp | null;
  /** A refetch: it makes a new version of this entry rather than an entry of its own. */
  version_for_entry_id: ColumnType<string | null, string | null | undefined, string | null>;
  /** An automatic refetch's better copy: it replaces this rendition for everyone who plays it. */
  upgrade_of_rendition_id: ColumnType<string | null, string | null | undefined, string | null>;
}

/** `sources`: a playlist someone queued from a preview. */
export interface SourcesTable {
  id: Generated<string>;
  extractor: string;
  source_id: string;
  kind: "playlist";
  title: string | null;
  url: string;
  created_at: Created;
}

export interface UserSourcesTable {
  user_id: string;
  source_id: string;
  queued_at: Created;
  /** This person keeps the playlist's videos out of Library › Videos and Audio (docs/library.md). */
  hide_from_library: Generated<boolean>;
}

export interface SourceItemsTable {
  source_id: string;
  extractor: string;
  video_id: string;
  position: number;
}

export interface EntryTagsTable {
  entry_id: string;
  tag: string;
}

/** `playlists`: a person's hand-made playlist (docs/sharing.md). */
export interface PlaylistsTable {
  id: Generated<string>;
  user_id: string;
  name: string;
  description: string | null;
  /**
   * Its videos stay out of Library › Videos and Audio (docs/library.md "Hiding from the
   * library").
   */
  hide_from_library: Generated<boolean>;
  created_at: Created;
  updated_at: Defaulted<Date | string>;
}

export interface PlaylistItemsTable {
  playlist_id: string;
  user_id: string;
  entry_id: string;
  position: number;
  added_at: Created;
}

/** `site_logins`: a person's saved login for one yt-dlp site, the password sealed. */
export interface SiteLoginsTable {
  user_id: string;
  site: string;
  username: string;
  password_sealed: Buffer;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: Defaulted<Date>;
}

/**
 * A media's scrub previews, once made (docs/library.md "Scrub previews"): its grids are
 * `scrubSheetKey(media_id, 0 .. sheets - 1)`. No foreign key: the reaper trashes an orphan's grids.
 */
export interface ScrubPreviewsTable {
  media_id: string;
  every_seconds: number;
  frames: number;
  width: number;
  height: number;
  sheets: number;
  bytes: ColumnType<string, number, number>;
  created_at: Created;
}

/** Whose stills smart search has read, and with which model (docs/smart-search.md). */
export interface PictureReadingsTable {
  media_id: string;
  model: string;
  stills: number;
  read_at: ColumnType<Date, Date | undefined, Date>;
  /** They could not be read, three times over: tried again a day later (`smartSearch/sweep.ts`). */
  failed_at: Date | null;
}

/**
 * A still's vector. The one table no migration makes: it needs the `vector` extension, so the server
 * makes it where there is one (`src/smartSearch/vectors.ts`), and nothing else may read it.
 */
export interface PictureVectorsTable {
  media_id: string;
  model: string;
  /** The still's number in the video's scrub previews, and the second it stands for. */
  still: number;
  at_s: number;
  /** A `halfvec`, as text. */
  v: string;
}

/** Kysely table map: one entry per table the migrations create. */
export interface Database extends StreamsTables {
  push_devices: PushDevicesTable;
  vapid_keys: VapidKeysTable;
  users: UsersTable;
  auth_sessions: AuthSessionsTable;
  auth_logins: AuthLoginsTable;
  oidc_grants: OidcGrantsTable;
  api_tokens: ApiTokensTable;
  site_logins: SiteLoginsTable;
  site_cookies: SiteCookiesTable;
  push_device_tombstones: PushDeviceTombstonesTable;
  format_profiles: FormatProfilesTable;
  user_default_profiles: UserDefaultProfilesTable;
  hidden_profiles: HiddenProfilesTable;
  media: MediaTable;
  scrub_previews: ScrubPreviewsTable;
  picture_readings: PictureReadingsTable;
  picture_vectors: PictureVectorsTable;
  renditions: RenditionsTable;
  library_entries: LibraryEntriesTable;
  download_requests: DownloadRequestsTable;
  downloads: DownloadsTable;
  subtitles: SubtitlesTable;
  caption_segments: CaptionSegmentsTable;
  sources: SourcesTable;
  user_sources: UserSourcesTable;
  source_items: SourceItemsTable;
  entry_tags: EntryTagsTable;
  watch_progress: WatchProgressTable;
  media_edits: MediaEditsTable;
  subscriptions: SubscriptionsTable;
  subscription_items: SubscriptionItemsTable;
  websub_topics: WebsubTopicsTable;
  storage_trash: StorageTrashTable;
  rendition_keyframes: RenditionKeyframesTable;
  playback_sessions: PlaybackSessionsTable;
  playback_live: PlaybackLiveTable;
  playback_segments: PlaybackSegmentsTable;
  playlists: PlaylistsTable;
  playlist_items: PlaylistItemsTable;
  shares: SharesTable;
  share_people: SharePeopleTable;
  clip_shares: ClipSharesTable;
  clip_share_people: SharePeopleTable;
  saved_clips: SavedClipsTable;
  groups: GroupsTable;
  group_members: GroupMembersTable;
  notification_prefs: NotificationPrefsTable;
  user_preferences: UserPreferencesTable;
  now_playing: NowPlayingTable;
  hidden_channels: HiddenChannelsTable;
  site_cooldowns: SiteCooldownsTable;
  rate_limit_events: RateLimitEventsTable;
  task_events: TaskEventsTable;
  entry_versions: EntryVersionsTable;
  replicas: ReplicasTable;
  jobs: JobsTable;
  job_limits: JobLimitsTable;
  download_progress: DownloadProgressTable;
  signin_failures: SigninFailuresTable;
  uploads: UploadsTable;
  upload_parts: UploadPartsTable;
  exports: ExportsTable;
  save_links: SaveLinksTable;
  notices: NoticesTable;
}
