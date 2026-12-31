import { z } from "@hono/zod-openapi";
import { WebLink } from "./links.ts";

/**
 * Why a download or probe failed: every yt-dlp wrapper error kind, plus `storage` for a file that
 * could not be stored and `not_a_feed` for a single video pasted to subscribe to. The web shows a message per kind, so a new kind breaks `tsc` there.
 */
export const DOWNLOAD_ERROR_KINDS = [
  "unavailable",
  "private",
  "geo_blocked",
  "age_restricted",
  "login_required",
  "login_failed",
  "rate_limited",
  "network",
  "unsupported_url",
  "unknown",
  "invalid_url",
  "invalid_arguments",
  "cancelled",
  "timed_out",
  "spawn_failed",
  "invalid_output",
  "storage",
  "not_a_feed",
] as const;
export const DownloadErrorKind = z.enum(DOWNLOAD_ERROR_KINDS).openapi("DownloadErrorKind");
export type DownloadErrorKind = z.infer<typeof DownloadErrorKind>;

export const DownloadState = z
  .enum(["queued", "running", "done", "failed", "cancelled"])
  .openapi("DownloadState");
export type DownloadState = z.infer<typeof DownloadState>;

/**
 * `waiting`: a live link that can't be fetched from its start, waiting for its broadcast to end to
 * download its VOD (docs/downloads.md "Live links").
 */
export const RequestState = z
  .enum(["probing", "choosing", "queued", "failed", "waiting"])
  .openapi("RequestState");
export type RequestState = z.infer<typeof RequestState>;

const Id = z.uuid();
const ProfileName = z.string().trim().min(1).max(64);
const Word = z.string().regex(/^[a-z0-9]{1,16}$/);

/** SponsorBlock's segment categories a person can show or skip (Settings › SponsorBlock). */
export const SPONSORBLOCK_CATEGORIES = [
  "sponsor",
  "intro",
  "outro",
  "selfpromo",
  "preview",
  "hook",
  "filler",
  "interaction",
  "music_offtopic",
] as const;
export const SponsorBlockCategory = z.enum(SPONSORBLOCK_CATEGORIES).openapi("SponsorBlockCategory");
export type SponsorBlockCategory = z.infer<typeof SponsorBlockCategory>;

/**
 * SponsorBlock's whole-video labels (docs/automation.md#sponsorblock): the video as a whole is a
 * sponsor's, exclusive access to something, or self-promotion. In the order SponsorBlock ranks
 * them when a video has several: one shows.
 */
export const SPONSORBLOCK_LABELS = ["sponsor", "exclusive_access", "selfpromo"] as const;
export const SponsorBlockLabel = z.enum(SPONSORBLOCK_LABELS).openapi("SponsorBlockLabel");
export type SponsorBlockLabel = z.infer<typeof SponsorBlockLabel>;

/**
 * A SponsorBlock segment as one person's setting has it (docs/automation.md#sponsorblock), in
 * seconds on the file's own timeline: drawn on the player's timeline (`show`), jumped over
 * (`skip`), or both. Files keep every segment; nothing is cut from them.
 */
export const SponsorSegment = z
  .object({
    start: z.number(),
    end: z.number(),
    category: SponsorBlockCategory,
    show: z.boolean(),
    skip: z.boolean(),
  })
  .openapi("SponsorSegment");
export type SponsorSegment = z.infer<typeof SponsorSegment>;

/**
 * The video codec a profile prefers among copies of the same height, the highest resolution still
 * first; a video without it gets the closest codec yt-dlp ranks (docs/downloads.md#format-profiles).
 */
export const VideoCodec = z.enum(["av1", "vp9", "h265", "h264"]).openapi("VideoCodec");
export type VideoCodec = z.infer<typeof VideoCodec>;

/**
 * A subtitle language a profile asks for: a language code (`en`, `pt-BR`, `zh-Hans`), which takes
 * its regional variants too (`en` takes `en-GB`); never yt-dlp's `-orig` label or a pattern.
 */
export const SubtitleLanguage = z
  .string()
  .regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/)
  .refine((lang) => !lang.endsWith("-orig"), "a language code, not yt-dlp's -orig label")
  .openapi("SubtitleLanguage");

/**
 * Which subtitles a profile's downloads fetch (docs/library.md "Subtitles and chapters"): none
 * (`enabled` false, the languages kept for later), or the video's own subtitles in each language,
 * else (`automatic`) the captions of what is spoken in it; never a machine translation. Subtitles
 * belong to the video, so a change applies to later downloads and leaves `revision` alone.
 */
export const ProfileSubtitles = z
  .object({
    enabled: z.boolean(),
    /** Kept once each, in order (the server drops a repeat). */
    languages: z.array(SubtitleLanguage).min(1).max(16),
    automatic: z.boolean(),
  })
  .openapi("ProfileSubtitles");
export type ProfileSubtitles = z.infer<typeof ProfileSubtitles>;

/** A new profile's subtitles unless it says: English, with automatic captions. */
export const DEFAULT_PROFILE_SUBTITLES: ProfileSubtitles = {
  enabled: true,
  languages: ["en"],
  automatic: true,
};

/**
 * A yt-dlp preset: a built-in the caller kept, or one of their own; nobody sees another person's.
 * Editing a built-in makes it the caller's own copy, and deleting one hides it, for them alone.
 * `revision` changes whenever the file-shaping arguments do.
 */
export const FormatProfile = z
  .object({
    id: Id,
    name: z.string(),
    format: z.string(),
    mergeFormat: z.string().nullable(),
    /** Null: no preference, yt-dlp's own order. */
    videoCodec: VideoCodec.nullable(),
    audioOnly: z.boolean(),
    audioFormat: z.string().nullable(),
    extraArgs: z.array(z.string()),
    subtitles: ProfileSubtitles,
    /** A built-in the caller hasn't changed, shared with everyone; false for their own. */
    builtIn: z.boolean(),
    /** The caller's default: their own choice, or else the built-in default. */
    isDefault: z.boolean(),
    revision: z.string(),
  })
  .openapi("FormatProfile");
export type FormatProfile = z.infer<typeof FormatProfile>;

export const NewFormatProfileBody = z
  .object({
    name: ProfileName,
    format: z.string().min(1).max(512),
    mergeFormat: Word.nullable().default(null),
    videoCodec: VideoCodec.nullable().default(null),
    audioOnly: z.boolean().default(false),
    audioFormat: Word.nullable().default(null),
    extraArgs: z.array(z.string().max(512)).max(64).default([]),
    subtitles: ProfileSubtitles.default({ ...DEFAULT_PROFILE_SUBTITLES }),
  })
  .openapi("NewFormatProfileBody");
export type NewFormatProfileBody = z.infer<typeof NewFormatProfileBody>;

export const FormatProfilePatch = z
  .object({
    name: ProfileName.optional(),
    format: z.string().min(1).max(512).optional(),
    mergeFormat: Word.nullable().optional(),
    videoCodec: VideoCodec.nullable().optional(),
    audioOnly: z.boolean().optional(),
    audioFormat: Word.nullable().optional(),
    extraArgs: z.array(z.string().max(512)).max(64).optional(),
    subtitles: ProfileSubtitles.optional(),
  })
  .openapi("FormatProfilePatch");
export type FormatProfilePatch = z.infer<typeof FormatProfilePatch>;

/** Which visible profile the caller downloads with when they pick none. */
export const DefaultProfileBody = z.object({ profileId: Id }).openapi("DefaultProfileBody");
export type DefaultProfileBody = z.infer<typeof DefaultProfileBody>;

export const NewDownloadBody = z
  .object({
    /** `https://` is assumed when the link has no scheme. */
    url: WebLink,
    /** Omitted: the default profile. */
    profileId: Id.optional(),
    /**
     * `subscribe` (Subscriptions › Add subscription): the link is for a subscription, so a single
     * video fails as `not_a_feed` instead of being downloaded. Omitted: `download`.
     */
    intent: z.enum(["download", "subscribe"]).optional(),
  })
  .openapi("NewDownloadBody");
export type NewDownloadBody = z.infer<typeof NewDownloadBody>;

/** How many videos a YouTube search lists (`POST /api/downloads/search`). */
export const YOUTUBE_SEARCH_RESULTS = 10;

/**
 * Search YouTube (the Ctrl+K palette's "Search YouTube for …"): a worker lists the top
 * `YOUTUBE_SEARCH_RESULTS` videos as a preview whose entries download one by one.
 */
export const NewSearchBody = z
  .object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((value) => !/\p{Cc}/u.test(value), "no control characters"),
  })
  .openapi("NewSearchBody");
export type NewSearchBody = z.infer<typeof NewSearchBody>;

/** One video in a playlist or channel preview. */
export const PreviewEntry = z
  .object({
    id: z.string(),
    extractor: z.string(),
    /** The page to download it from. */
    url: z.string(),
    title: z.string().nullable(),
    duration: z.number().nullable(),
    uploader: z.string().nullable(),
    thumbnailUrl: z.string().nullable(),
  })
  .openapi("PreviewEntry");
export type PreviewEntry = z.infer<typeof PreviewEntry>;

/** A group of preview entries: a channel tab, or the one group of a plain playlist. */
export const PreviewGroup = z
  .object({
    name: z.string(),
    /** The listing's URL (a channel tab, or the pasted link); what a subscription follows. */
    url: z.string().nullable().default(null),
    /** Whether the preview starts with this group's entries ticked. */
    ticked: z.boolean(),
    /** True when the group was cut at the server's entry limit. */
    truncated: z.boolean(),
    entries: z.array(PreviewEntry),
  })
  .openapi("PreviewGroup");
export type PreviewGroup = z.infer<typeof PreviewGroup>;

/** A pasted link: probed by a worker, then previewed when it is a playlist or channel. */
export const DownloadRequest = z
  .object({
    id: Id,
    url: z.string(),
    profileId: Id,
    state: RequestState,
    kind: z.enum(["video", "playlist", "channel"]).nullable(),
    title: z.string().nullable(),
    groups: z.array(PreviewGroup),
    errorKind: DownloadErrorKind.nullable(),
    errorMessage: z.string().nullable(),
    /** A failed probe's last stderr lines from yt-dlp, redacted, for a Details disclosure. */
    stderrTail: z.array(z.string()),
    /**
     * While the probe waits out its site's rate limit (`errorKind` "rate_limited"; docs/downloads.md
     * "Rate limits"): when it tries again. Null otherwise.
     */
    retryAt: z.iso.datetime().nullable(),
    /**
     * The entries the person picked in the preview so far (`PUT .../selection`), kept while it
     * waits for them; null until they change anything, when the groups' own ticks stand.
     */
    selected: z.array(z.string()).nullable(),
    /** The link's site by its registered name ("youtube.com"), as `SiteCookies` names the saved ones. */
    site: z.string().nullable().default(null),
    /**
     * It is looked at, or was listed, with the caller's cookies, at their word (docs/downloads.md
     * "Cookies"): the videos picked from it can have them too (`QueueSelectionBody.useCookies`). Or
     * it failed, though it had them.
     */
    withCookies: z.boolean().default(false),
    createdAt: z.iso.datetime(),
  })
  .openapi("DownloadRequest");
export type DownloadRequest = z.infer<typeof DownloadRequest>;

/** The entries picked so far in a preview, saved as the person ticks them. */
export const SelectionBody = z
  .object({ entryIds: z.array(z.string().min(1).max(256)).max(10_000) })
  .openapi("SelectionBody");
export type SelectionBody = z.infer<typeof SelectionBody>;

/**
 * A pasted playlist or channel whose preview waits for the person to pick from it, for a day from
 * when it was ready (docs/downloads.md): the bell lists these.
 */
export const ReadyPreview = z
  .object({
    id: Id,
    url: z.string(),
    title: z.string().nullable(),
    kind: z.enum(["playlist", "channel"]),
    /** How many entries the preview lists, and how many are picked (the saved ones, or the ticked groups'). */
    entries: z.number().int(),
    selected: z.number().int(),
    /** When it is deleted unless queued. */
    expiresAt: z.iso.datetime(),
  })
  .openapi("ReadyPreview");
export type ReadyPreview = z.infer<typeof ReadyPreview>;

export const QueueSelectionBody = z
  .object({
    entryIds: z.array(z.string().min(1).max(256)).min(1).max(10_000),
    /**
     * Download each with the caller's cookies for its site (docs/downloads.md "Cookies"): only from a
     * list opened with them, and only from a signed-in browser.
     */
    useCookies: z.boolean().default(false),
  })
  .openapi("QueueSelectionBody");
export type QueueSelectionBody = z.infer<typeof QueueSelectionBody>;

export const QueueSelectionResult = z
  .object({
    queued: z.number().int(),
    /** Already in the library, or already being downloaded. */
    skipped: z.number().int(),
  })
  .openapi("QueueSelectionResult");
export type QueueSelectionResult = z.infer<typeof QueueSelectionResult>;

export const DownloadProgress = z
  .object({
    /** `recording`: a live broadcast, of which only what is written so far is known. */
    phase: z.enum(["downloading", "recording", "merging", "postprocessing", "storing"]),
    percent: z.number().nullable(),
    downloadedBytes: z.number().nullable(),
    totalBytes: z.number().nullable(),
    /** Bytes per second. */
    speed: z.number().nullable(),
    /** Seconds left. */
    eta: z.number().nullable(),
  })
  .openapi("DownloadProgress");
export type DownloadProgress = z.infer<typeof DownloadProgress>;

/**
 * What a download knows of its video once its fetch has begun (docs/downloads.md "Live progress"),
 * for the Library's tile while it downloads.
 */
export const DownloadVideo = z
  .object({
    channel: z.string().nullable(),
    duration: z.number().nullable(),
    thumbnailUrl: z.string().nullable(),
  })
  .openapi("DownloadVideo");
export type DownloadVideo = z.infer<typeof DownloadVideo>;

export const Download = z
  .object({
    id: Id,
    owner: z.object({ id: Id, displayName: z.string() }),
    url: z.string(),
    title: z.string().nullable(),
    extractor: z.string(),
    videoId: z.string(),
    profileId: Id,
    /** The shared fetch this download waits on; progress events carry it. */
    fetchKey: z.string(),
    state: DownloadState,
    progress: DownloadProgress.nullable(),
    errorKind: DownloadErrorKind.nullable(),
    errorMessage: z.string().nullable(),
    stderrTail: z.array(z.string()),
    attempts: z.number().int(),
    /**
     * While the download waits, queued, out its site's rate limit (`errorKind` "rate_limited";
     * docs/downloads.md "Rate limits"): when it tries again. Null otherwise.
     */
    retryAt: z.iso.datetime().nullable(),
    /**
     * While the download waits, queued, for its owner's OK because yt-dlp expects it to be larger
     * than the server's limit (docs/downloads.md "Large downloads"): that estimate and the limit,
     * in bytes. `POST /api/downloads/{id}/confirm` lets it go ahead. `toast`: whether the app asks
     * in a toast, on every device of its owner's: until they answer, or dismiss it with `POST
     * /api/downloads/{id}/dismiss`, unless they turned those toasts off. Null otherwise.
     */
    sizeHold: z
      .object({
        expectedBytes: z.number().int(),
        limitBytes: z.number().int(),
        // A replica of the release before says nothing of it.
        toast: z.boolean().default(false),
      })
      .nullable(),
    /**
     * While the download waits, queued, for its broadcast to end, its recording having failed
     * (docs/downloads.md "Live links"): since when. It fetches the broadcast's VOD then. Null
     * otherwise.
     */
    endWaitSince: z.iso.datetime().nullable(),
    /**
     * The site whose saved cookies it could be tried with, by its registered name ("youtube.com"), as
     * `SiteCookies` names them; null for one that never may (an automatic better copy, everyone's).
     */
    site: z.string().nullable().default(null),
    /**
     * It is waiting or running with its owner's cookies, at their word (docs/downloads.md "Cookies"),
     * or failed though it had them.
     */
    withCookies: z.boolean().default(false),
    createdAt: z.iso.datetime(),
    startedAt: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
    /** Sound alone: it ends up in Library › Audio. */
    audioOnly: z.boolean().default(false),
    /** Null until the server knows it (a replica of the release before never says). */
    video: DownloadVideo.nullable().default(null),
    /**
     * Its owner hides the video's channel from the library (docs/library.md "Hiding from the
     * library"), or hides some channel while this one's isn't known yet.
     */
    hidden: z.boolean().default(false),
    /**
     * A refetch (docs/library.md "Versions"): the library entry whose new version it fetches, which
     * the library already shows; an automatic refetch's better copy (docs/automation.md): its
     * owner's entry it replaces the copy of. Null for every other download.
     */
    versionOf: Id.nullable().default(null),
  })
  .openapi("Download");
export type Download = z.infer<typeof Download>;

/** One message on `GET /api/downloads/events`. */
export const DownloadEvent = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("state"), download: Download }),
    z.object({ type: z.literal("progress"), fetchKey: z.string(), progress: DownloadProgress }),
    z.object({ type: z.literal("removed"), id: Id }),
    /** The caller's notifications changed (docs/push.md#the-list-in-the-app): fetch them again. */
    z.object({ type: z.literal("notice") }),
    /** The caller's hover previews being made changed (docs/library.md): fetch them again. */
    z.object({ type: z.literal("previews") }),
    /** The caller's pasted links waiting for a pick changed (one is ready, or went): fetch them again. */
    z.object({ type: z.literal("requests") }),
    /**
     * An upload of the caller's was filed (docs/uploads.md): their library changed, fetch its lists
     * again. A finished download says so by its `state` event instead.
     */
    z.object({ type: z.literal("library") }),
    /**
     * A check of one of the caller's saved stream channels changed what it says (docs/streams.md#channels):
     * fetch them again.
     */
    z.object({ type: z.literal("streamChannels") }),
    /** What the caller is playing changed (docs/library.md "Mini player"): fetch it again. */
    z.object({ type: z.literal("nowPlaying") }),
    /**
     * How the caller's SponsorBlock refetch of an entry went (docs/automation.md#sponsorblock):
     * `found` segments the caller's setting shows or skips now, of the `total` SponsorBlock has in
     * any category, and whether the file has a `highlight`; or why it failed (`error`, and `found`
     * and `total` null). Fetch the entry again. A `quiet` one is a refresh as the entry's page
     * opened (docs/automation.md#sponsorblock), sent only when something changed: no toast. A
     * replica of the release before sends neither `total`, `highlight` nor `quiet`.
     */
    z.object({
      type: z.literal("skips"),
      entryId: Id,
      found: z.number().int().min(0).nullable(),
      error: z.string().nullable(),
      total: z.number().int().min(0).nullable().default(null),
      highlight: z.boolean().default(false),
      quiet: z.boolean().default(false),
    }),
    /**
     * How the person's Refetch of an entry went (docs/library.md "Versions"): its new version is
     * being fetched (`queued`), the site still has the same file, so nothing was (`same`, for a
     * Fetch anyway), or asking the site failed (`failed`, saying why).
     */
    z.object({
      type: z.literal("refetch"),
      entryId: Id,
      outcome: z.enum(["queued", "same", "failed"]),
      error: z.string().nullable(),
    }),
  ])
  .openapi("DownloadEvent");
export type DownloadEvent = z.infer<typeof DownloadEvent>;

export const WatchProgress = z
  .object({ position: z.number(), duration: z.number(), watched: z.boolean() })
  .openapi("WatchProgress");
export type WatchProgress = z.infer<typeof WatchProgress>;

export const EntryOrigin = z.enum(["download", "upload"]).openapi("EntryOrigin");
export type EntryOrigin = z.infer<typeof EntryOrigin>;

export const LibraryEntry = z
  .object({
    id: Id,
    mediaId: Id,
    title: z.string(),
    /**
     * Who the video is by: its channel, else its uploader, else the site's own name ("Vimeo",
     * "example.com"), so the server always sends one. Only `channelKey` says a channel page exists.
     */
    channel: z.string().nullable(),
    /** YYYY-MM-DD. */
    uploadDate: z.string().nullable(),
    duration: z.number().nullable(),
    thumbnailUrl: z.string().nullable(),
    /**
     * The hover preview: the whole video at 480p with its sound, an MP4 (docs/library.md "Hover
     * previews"); null until it is made, and for audio.
     */
    previewUrl: z.string().nullable(),
    /** Whether the file has a picture: the tile previews it (a live copy until `previewUrl` is made). */
    hasVideo: z.boolean(),
    /** The format profile it was downloaded with; null for an upload, or once the profile is gone. */
    profileName: z.string().nullable(),
    /** Downloaded from a site, or uploaded by someone (docs/uploads.md). */
    origin: EntryOrigin,
    sizeBytes: z.number(),
    container: z.string().nullable(),
    addedAt: z.iso.datetime(),
    /** The caller's progress on this video; null before they start it. */
    progress: WatchProgress.nullable(),
    tags: z.array(z.string()),
    /** Retention never removes a kept entry. */
    kept: z.boolean(),
    /** The subscription that brought it, if any. */
    subscription: z
      .object({
        id: Id,
        title: z.string().nullable(),
        /**
         * Its retention may remove this entry (keep the last N, or remove watched after N days), so
         * Keep matters; false when it keeps every video. True from a replica that doesn't say.
         */
        hasRetention: z.boolean().default(true),
      })
      .nullable(),
    /** The channel page's key; null when the site gives no channel. */
    channelKey: z.string().nullable(),
    /**
     * SponsorBlock's whole-video label, the badge on its thumbnail; null when it has none, for
     * other sites, and from a replica that doesn't say.
     */
    sponsorLabel: SponsorBlockLabel.nullable().default(null),
  })
  .openapi("LibraryEntry");
export type LibraryEntry = z.infer<typeof LibraryEntry>;
