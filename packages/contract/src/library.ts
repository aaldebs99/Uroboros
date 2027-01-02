import { z } from "@hono/zod-openapi";
import { LibraryEntry, SponsorSegment } from "./downloads.ts";
import { PlaybackFacts } from "./playback.ts";

export const MAX_TAGS = 20;
export const LIBRARY_PAGE_SIZE = 60;
/** A search (`q`) is 3–200 characters, at most 8 words or "quoted phrases" (docs/library.md). */
export const SEARCH_MIN_CHARS = 3;
export const SEARCH_MAX_CHARS = 200;
export const SEARCH_MAX_TERMS = 8;

/** A tag: trimmed, lower-cased, 1–32 characters. */
export const Tag = z.string().trim().toLowerCase().min(1).max(32).openapi("Tag");

export const Chapter = z
  .object({ start: z.number(), end: z.number().nullable(), title: z.string().nullable() })
  .openapi("Chapter");
export type Chapter = z.infer<typeof Chapter>;

export const LibrarySort = z
  .enum(["added", "uploaded", "title", "duration", "position", "relevance"])
  .openapi("LibrarySort");
export type LibrarySort = z.infer<typeof LibrarySort>;

/**
 * Library › Videos or Library › Audio: whether the file has a picture (a video stream; cover art
 * is not one), or sound alone (docs/library.md "Videos and audio").
 */
export const LibraryKind = z.enum(["video", "audio"]).openapi("LibraryKind");
export type LibraryKind = z.infer<typeof LibraryKind>;

/** Where a search matched that the tile doesn't show already (docs/library.md "Search"). */
export const SearchMatchSource = z
  .enum(["chapter", "description", "captions"])
  .openapi("SearchMatchSource");
export type SearchMatchSource = z.infer<typeof SearchMatchSource>;

/** A short line around the match, its terms marked. */
export const SearchSnippet = z
  .array(z.object({ text: z.string(), mark: z.boolean() }))
  .max(64)
  .openapi("SearchSnippet");
export type SearchSnippet = z.infer<typeof SearchSnippet>;

export const SearchMatch = z
  .object({
    in: SearchMatchSource,
    snippet: SearchSnippet,
    /** Where it plays from, in seconds: the chapter's start, or the caption line's; null otherwise. */
    start: z.number().min(0).nullable(),
  })
  .openapi("SearchMatch");
export type SearchMatch = z.infer<typeof SearchMatch>;

/** The one place a search looks (`in`); `title` is the title, or it and the channel together. */
export const SearchIn = z
  .enum(["title", "chapter", "picture", "captions", "description"])
  .openapi("SearchIn");
export type SearchIn = z.infer<typeof SearchIn>;

/**
 * A place a search found a video in; `channel` is the channel's name, beside the title, and
 * `picture` is what a still shows (docs/smart-search.md).
 */
export const SearchHitSource = z
  .enum(["title", "channel", "chapter", "picture", "captions", "description"])
  .openapi("SearchHitSource");
export type SearchHitSource = z.infer<typeof SearchHitSource>;

/** Stills across and down a grid of them (docs/library.md "Scrub previews"). */
export const STILL_GRID = 5;

/** A still of the video: the grid it is in, its place there, row by row, and its size in pixels. */
export const SearchStill = z
  .object({
    gridUrl: z.string(),
    at: z
      .number()
      .int()
      .min(0)
      .max(STILL_GRID * STILL_GRID - 1),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  })
  .openapi("SearchStill");
export type SearchStill = z.infer<typeof SearchStill>;

/**
 * One place a search found a video in; a title's or channel's snippet is the whole of it, and a
 * picture's is empty: it has the `still` instead (absent once the video's grids are gone), and its
 * `start` is that still's second. A title, chapter or caption line holds every word of the search,
 * unless the match needed several places (the title with the channel, or both with the
 * description): each of those then holds some.
 */
export const SearchHit = SearchMatch.extend({
  in: SearchHitSource,
  still: SearchStill.optional(),
}).openapi("SearchHit");
export type SearchHit = z.infer<typeof SearchHit>;

/**
 * A library page's entry: with `q`, also where it matched, and what the tile's ⋮ menu offers beyond
 * the entry's own fields.
 */
export const LibraryPageEntry = LibraryEntry.extend({
  /** With `q`: every place it matched, the strongest first. Absent from a replica that doesn't say. */
  matches: z.array(SearchHit).optional(),
  /**
   * With `q`: the strongest of `matches` found by its words that the title and channel don't show
   * already; null when there is none.
   */
  match: SearchMatch.nullable().optional(),
  /**
   * The video's page on its site, for the tile's Open on original site; null for an upload. Null
   * from a replica that doesn't say.
   */
  webpageUrl: z.string().nullable().default(null),
  /**
   * The caller's own downloaded YouTube video: they may fetch its SponsorBlock segments again
   * (`POST /api/library/{id}/skip-segments/refetch`), as the item says. False from a replica that
   * doesn't say.
   */
  sponsorSegmentsRefetchable: z.boolean().default(false),
  /**
   * The caller's own video from a site: they may fetch it again as a new version
   * (`POST /api/library/{id}/refetch`), as the item says. False from a replica that doesn't say.
   */
  refetchable: z.boolean().default(false),
  /**
   * The caller's own playlists holding it, for Save to playlist over several videos; none on
   * someone else's library and from a replica that doesn't say.
   */
  playlistIds: z.array(z.uuid()).default([]),
}).openapi("LibraryPageEntry");
export type LibraryPageEntry = z.infer<typeof LibraryPageEntry>;

export const LibraryPage = z
  .object({
    entries: z.array(LibraryPageEntry),
    /** Pass as `cursor` for the next page; null on the last one. */
    nextCursor: z.string().nullable(),
  })
  .openapi("LibraryPage");
export type LibraryPage = z.infer<typeof LibraryPage>;

export const SubtitleTrack = z
  .object({
    id: z.uuid(),
    lang: z.string(),
    name: z.string().nullable(),
    automatic: z.boolean(),
    url: z.string(),
  })
  .openapi("SubtitleTrack");
export type SubtitleTrack = z.infer<typeof SubtitleTrack>;

/** A video's own details, its site's (or its uploader's), under the caller's own. */
export const OriginalDetails = z
  .object({
    title: z.string(),
    description: z.string().nullable(),
    channel: z.string().nullable(),
  })
  .openapi("OriginalDetails");
export type OriginalDetails = z.infer<typeof OriginalDetails>;

/**
 * One stored copy of an entry's video (docs/library.md "Versions"): its first download, or a
 * refetch. The entry plays its current one, and its share links and Save follow it.
 */
export const EntryVersion = z
  .object({
    id: z.uuid(),
    /** The video's title when this copy was fetched. */
    title: z.string().nullable(),
    fetchedAt: z.iso.datetime(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    sizeBytes: z.number().int().nonnegative(),
    current: z.boolean(),
  })
  .openapi("EntryVersion");
export type EntryVersion = z.infer<typeof EntryVersion>;

/** Which of an entry's versions to play (`PUT /api/library/{id}/version`). */
export const SetVersionBody = z.object({ versionId: z.uuid() }).openapi("SetVersionBody");
export type SetVersionBody = z.infer<typeof SetVersionBody>;

/**
 * Refetch (`POST /api/library/{id}/refetch`): the site is asked first, and nothing is fetched when
 * it still has the same file, unless `force` (Fetch anyway).
 */
export const RefetchBody = z.object({ force: z.boolean().default(false) }).openapi("RefetchBody");
export type RefetchBody = z.infer<typeof RefetchBody>;

/** One entry with what its page and player need. */
export const LibraryItem = LibraryEntry.extend({
  description: z.string().nullable(),
  chapters: z.array(Chapter),
  /** The file's SponsorBlock segments the caller shows or skips (Settings › SponsorBlock). */
  sponsorSegments: z.array(SponsorSegment),
  /**
   * SponsorBlock's highlight, in seconds on the file's timeline: the moment people marked as what
   * the video is for; null when it has none.
   */
  sponsorHighlight: z.number().nullable(),
  /**
   * The caller's own downloaded YouTube video: they may fetch its SponsorBlock segments again
   * (`POST /api/library/{id}/skip-segments/refetch`).
   */
  sponsorSegmentsRefetchable: z.boolean(),
  subtitles: z.array(SubtitleTrack),
  /** Inline, range-capable; may redirect to a presigned URL. */
  streamUrl: z.string(),
  /**
   * The scrub previews' WebVTT index (docs/library.md "Scrub previews"), for the player's scrub bar:
   * each cue a still in a grid, by a URL relative to it; null until they are made (and from a
   * replica of the release before, which knows none).
   */
  scrubUrl: z.string().nullable().default(null),
  webpageUrl: z.string().nullable(),
  /** The caller's YouTube playlists this video is in. */
  sources: z.array(z.object({ id: z.uuid(), title: z.string().nullable() })),
  /** The caller's own (manual) playlists this video is in. */
  playlists: z.array(z.object({ id: z.uuid(), name: z.string() })),
  /** ffprobe's codec names (with the entry's `container`): does this browser play the file? */
  videoCodec: z.string().nullable(),
  audioCodec: z.string().nullable(),
  /** Asks for, and follows, a compatible copy (docs/transcoding.md). */
  playbackUrl: z.string(),
  /** The owner's name when the caller sees it through a share (docs/sharing.md); null for their own. */
  sharedBy: z.string().nullable(),
  /** The caller uploaded it and may edit its details and thumbnail, for everyone (docs/uploads.md). */
  editable: z.boolean(),
  /**
   * Any other video of the caller's own: they may give it details of their own, for them alone
   * (docs/library.md#your-own-details).
   */
  personalEditable: z.boolean().default(false),
  /** The caller's own details are showing; `original` holds the ones they replaced. */
  edited: z.boolean().default(false),
  original: OriginalDetails.nullable().default(null),
  /**
   * The caller's own downloaded video, from a site: they may fetch it again as a new version
   * (`POST /api/library/{id}/refetch`).
   */
  refetchable: z.boolean().default(false),
  /** The caller's own entry's versions, newest first; empty for one seen through a share. */
  versions: z.array(EntryVersion).default([]),
  ...PlaybackFacts.shape,
}).openapi("LibraryItem");
export type LibraryItem = z.infer<typeof LibraryItem>;

/**
 * A short-lived link that saves one file without the session cookie (docs/downloads.md#saving-a-file):
 * the installed iPhone app hands it to Safari, which doesn't have the app's cookies.
 */
export const SaveLink = z
  .object({
    /** Same-origin, under `/api/public/saves/`; it works for any number of requests until it expires. */
    url: z.string(),
    expiresAt: z.iso.datetime(),
  })
  .openapi("SaveLink");
export type SaveLink = z.infer<typeof SaveLink>;

/**
 * Asks for a save link, optionally with its token chosen by the app (32 random bytes, base64url),
 * so the app knows the link inside the tap and can hand it to Safari at once.
 */
export const SaveLinkBody = z
  .object({
    token: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/)
      .optional(),
  })
  .openapi("SaveLinkBody");
export type SaveLinkBody = z.infer<typeof SaveLinkBody>;

/** An entry of the caller's, by id. */
export const EntryRef = z.object({ id: z.uuid() }).openapi("EntryRef");
export type EntryRef = z.infer<typeof EntryRef>;

export const ChannelSummary = z
  .object({
    key: z.string(),
    name: z.string(),
    extractor: z.string(),
    count: z.number().int(),
    latestUpload: z.string().nullable(),
    coverThumbnailUrl: z.string().nullable(),
    /** Whether the caller keeps this channel's videos out of the library (`hidden=false`). */
    hideFromLibrary: z.boolean(),
  })
  .openapi("ChannelSummary");
export type ChannelSummary = z.infer<typeof ChannelSummary>;

/** `PUT /api/library/channels/{key}/hidden`: whether the channel keeps its videos out of the library. */
export const ChannelHiddenBody = z.object({ hidden: z.boolean() }).openapi("ChannelHiddenBody");
export type ChannelHiddenBody = z.infer<typeof ChannelHiddenBody>;

export const ProgressBody = z
  .object({ position: z.number().min(0), duration: z.number().positive() })
  .openapi("ProgressBody");
export type ProgressBody = z.infer<typeof ProgressBody>;

export const WatchedBody = z.object({ watched: z.boolean() }).openapi("WatchedBody");
export type WatchedBody = z.infer<typeof WatchedBody>;

export const TagsBody = z
  .object({
    tags: z
      .array(Tag)
      .max(MAX_TAGS)
      .transform((tags) => [...new Set(tags)]),
  })
  .openapi("TagsBody");
export type TagsBody = z.infer<typeof TagsBody>;
