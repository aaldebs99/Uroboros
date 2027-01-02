import {
  LIBRARY_PAGE_SIZE,
  STILL_GRID,
  type LibraryEntry,
  type LibraryKind,
  type LibraryPage,
  type LibrarySort,
  type SearchIn,
  type SponsorBlockLabel,
} from "@uroboros/contract";
import { sql, type Kysely, type SelectQueryBuilder } from "kysely";
import type { Database } from "../db/schema.ts";
import { ApiError } from "../api/errors.ts";
import { EDITED_COLUMNS } from "./edits.ts";
import { channelKey, parseChannelKey } from "./channelKey.ts";
import { channelHides, inChannel } from "./channelMatch.ts";
import { linkMatch } from "./linkMatch.ts";
import { menuFactsFor } from "./menuFacts.ts";
import { originOf, platformName } from "./platform.ts";
import { thumbnailUrl } from "./thumbnailUrl.ts";
import { decodeCursor, encodeCursor, type Cursor } from "./cursor.ts";
import { hitsTable, underSearchTimeout } from "./search.ts";
import type { PictureQuery } from "../smartSearch/service.ts";
import { beyondNames, matchesFor, type MatchedRow } from "./searchMatches.ts";
import { sortSpec } from "./sorts.ts";
import { searchTerms } from "./searchTerms.ts";

export interface LibraryFilters {
  q?: string | undefined;
  /** With `q`: the one place to look in. */
  in?: SearchIn | undefined;
  /** A pasted link: the entries of the video it points at. */
  url?: string | undefined;
  channel?: string | undefined;
  source?: string | undefined;
  /** A manual playlist of the caller's. */
  playlist?: string | undefined;
  /** One entry (a shared video's listing). */
  entry?: string | undefined;
  tag?: string | undefined;
  watched?: boolean | undefined;
  /** Only the entries in one of the owner's playlists, of either kind (true), or in none (false). */
  inPlaylist?: boolean | undefined;
  /**
   * Only the entries the owner keeps out of the library, by a playlist or a channel that hides
   * (true), or those nothing keeps out (false).
   */
  hidden?: boolean | undefined;
  /** Only the files with a picture (video), or only those without (audio). */
  kind?: LibraryKind | undefined;
  sort?: LibrarySort | undefined;
  cursor?: string | undefined;
  /** Entries per page; `LIBRARY_PAGE_SIZE` when omitted. */
  limit?: number | undefined;
}

/**
 * `ownerId`'s entries with `viewerId`'s progress (the same person, unless through a share) and the
 * owner's own details of each video (`ed`, docs/library.md#your-own-details). The profile is a left
 * join: an upload's rendition has none, nor has one whose profile went with its owner's account.
 */
export function base(db: Kysely<Database>, viewerId: string, ownerId: string = viewerId) {
  return db
    .selectFrom("library_entries as e")
    .innerJoin("media as m", "m.id", "e.media_id")
    .innerJoin("renditions as r", "r.id", "e.rendition_id")
    .leftJoin("format_profiles as p", "p.id", "r.profile_id")
    .leftJoin("watch_progress as wp", (j) =>
      j.onRef("wp.media_id", "=", "e.media_id").on("wp.user_id", "=", viewerId),
    )
    .leftJoin("media_edits as ed", (j) =>
      j.onRef("ed.media_id", "=", "e.media_id").onRef("ed.user_id", "=", "e.user_id"),
    )
    .where("e.user_id", "=", ownerId);
}

type Base = ReturnType<typeof base>;

/** The channel a video shows in, the one the owner moved it to included (`listChannels`). */
function channelFilter(qb: Base, key: string): Base {
  const c = parseChannelKey(key);
  if (c === null) throw new ApiError("bad_request", "not a valid channel key");
  return qb.where(inChannel(c));
}

/** The entries of the video a pasted link points at (`linkMatch`). */
function linkFilter(qb: Base, link: string): Base {
  const match = linkMatch(link);
  return match.kind === "youtube"
    ? qb.where("m.extractor", "=", "youtube").where("m.video_id", "=", match.videoId)
    : qb.where("m.webpage_url", "in", match.urls);
}

/**
 * The entries in one of the owner's playlists (`listed`), or in none: one they made
 * (`playlist_items`), or a YouTube one they have (`user_sources`), which lists videos by extractor
 * and id. With `hiding`, only what keeps videos out of the library counts (docs/library.md "Hiding
 * from the library"): the playlists that hide, and the channels the owner hides. The playlist
 * lookups are on an index, `playlist_items_entry_idx` and `source_items`' key, and the channel's on
 * `hidden_channels`' key.
 */
function playlistFilter(qb: Base, listed: boolean, hiding = false): Base {
  return qb.where((eb) => {
    const made = eb
      .selectFrom("playlist_items as pi")
      .innerJoin("playlists as p", "p.id", "pi.playlist_id")
      .select("pi.entry_id")
      .whereRef("pi.entry_id", "=", "e.id");
    const youtube = eb
      .selectFrom("user_sources as us")
      .innerJoin("source_items as si", "si.source_id", "us.source_id")
      .select("si.video_id")
      .whereRef("us.user_id", "=", "e.user_id")
      .whereRef("si.extractor", "=", "m.extractor")
      .whereRef("si.video_id", "=", "m.video_id");
    const inAny = eb.or([
      eb.exists(hiding ? made.where("p.hide_from_library", "=", true) : made),
      eb.exists(hiding ? youtube.where("us.hide_from_library", "=", true) : youtube),
      ...(hiding ? [channelHides] : []),
    ]);
    return listed ? inAny : eb.not(inAny);
  });
}

function filtered(qb: Base, f: LibraryFilters): Base {
  let out = qb;
  if (f.url !== undefined) out = linkFilter(out, f.url);
  if (f.channel !== undefined) out = channelFilter(out, f.channel);
  if (f.tag !== undefined) {
    const tag = f.tag.trim().toLowerCase();
    out = out.where((eb) =>
      eb.exists(
        eb
          .selectFrom("entry_tags as t")
          .select("t.tag")
          .whereRef("t.entry_id", "=", "e.id")
          .where("t.tag", "=", tag),
      ),
    );
  }
  if (f.watched !== undefined)
    out = out.where(sql<boolean>`coalesce(wp.watched, false) = ${f.watched}`);
  if (f.inPlaylist !== undefined) out = playlistFilter(out, f.inPlaylist);
  if (f.hidden !== undefined) out = playlistFilter(out, f.hidden, true);
  if (f.kind !== undefined)
    out = out.where("r.video_codec", f.kind === "audio" ? "is" : "is not", null);
  return out;
}

async function ownsPlaylist(
  db: Kysely<Database>,
  userId: string,
  playlistId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom("playlists")
    .select("id")
    .where("user_id", "=", userId)
    .where("id", "=", playlistId)
    .executeTakeFirst();
  return row !== undefined;
}

async function ownsSource(
  db: Kysely<Database>,
  userId: string,
  sourceId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom("user_sources")
    .select("source_id")
    .where("user_id", "=", userId)
    .where("source_id", "=", sourceId)
    .executeTakeFirst();
  return row !== undefined;
}

export const dashed = (date: string | null): string | null => {
  const m = date === null ? null : /^(\d{4})(\d{2})(\d{2})$/.exec(date);
  return m === null ? null : `${m[1] ?? ""}-${m[2] ?? ""}-${m[3] ?? ""}`;
};

function chooseSort(f: LibraryFilters, terms: string[] | null): LibrarySort {
  const ordered = f.source !== undefined || f.playlist !== undefined;
  if (f.source !== undefined && f.playlist !== undefined) {
    throw new ApiError("bad_request", "source and playlist cannot be combined");
  }
  if (f.sort === "position" && !ordered) {
    throw new ApiError("bad_request", "sort=position needs a source or a playlist");
  }
  if (f.sort === "relevance" && terms === null)
    throw new ApiError("bad_request", "sort=relevance needs q");
  if (f.in !== undefined && terms === null) throw new ApiError("bad_request", "in needs q");
  return f.sort ?? (ordered ? "position" : terms !== null ? "relevance" : "added");
}

/** 404 unless the playlist filter names one of the caller's own. */
async function checkPlaylists(db: Kysely<Database>, userId: string, f: LibraryFilters) {
  if (f.source !== undefined && !(await ownsSource(db, userId, f.source))) {
    throw new ApiError("not_found", "no such playlist");
  }
  if (f.playlist !== undefined && !(await ownsPlaylist(db, userId, f.playlist))) {
    throw new ApiError("not_found", "no such playlist");
  }
}

/** Joins the playlist the filter names as `pos`, keeping only its entries. */
function inPlaylist(qb: Base, f: LibraryFilters): Base {
  const { source, playlist } = f;
  if (source !== undefined) {
    return qb.innerJoin("source_items as pos", (j) =>
      j
        .on("pos.source_id", "=", source)
        .onRef("pos.extractor", "=", "m.extractor")
        .onRef("pos.video_id", "=", "m.video_id"),
    );
  }
  if (playlist !== undefined) {
    return qb.innerJoin("playlist_items as pos", (j) =>
      j.on("pos.playlist_id", "=", playlist).onRef("pos.entry_id", "=", "e.id"),
    );
  }
  return qb;
}

export interface PageOptions {
  /** Whose entries they are, when the caller reaches them through a share. */
  as?: { ownerId: string };
  /** What `q` looks for in the pictures (smart search, docs/smart-search.md); null for its words alone. */
  lookFor?: ((q: string) => Promise<PictureQuery | null>) | undefined;
}

/**
 * What a search looks for in the pictures, if it does. A search's pages are ranked alike, or videos
 * would be skipped or listed twice: words alone when the first page was (the model didn't answer in
 * time), and `unavailable`, to be tried again, when it wasn't and the model doesn't answer now.
 */
async function inThePictures(
  f: LibraryFilters,
  cursor: Cursor | null,
  lookFor: PageOptions["lookFor"],
): Promise<PictureQuery | null> {
  if (f.q === undefined || (f.in !== undefined && f.in !== "picture")) return null;
  if (cursor !== null && cursor.pictures !== true) return null;
  const pictures = (await lookFor?.(f.q)) ?? null;
  if (pictures === null && cursor !== null)
    throw new ApiError("unavailable", "smart search isn't ready; try again in a moment");
  return pictures;
}

/**
 * One page of the caller's library (docs/library.md), or, with `as`, of another person's entries
 * the caller reaches through a share (the share's route checked that, and narrows with `entry`,
 * `playlist` or `source`); those entries carry none of the owner's tags, Keep or subscription,
 * and never offer a SponsorBlock refetch.
 */
export async function listLibraryPage(
  db: Kysely<Database>,
  userId: string,
  f: LibraryFilters,
  { as, lookFor }: PageOptions = {},
): Promise<LibraryPage> {
  const terms = f.q === undefined ? null : searchTerms(f.q);
  const sort = chooseSort(f, terms);
  if (as === undefined) await checkPlaylists(db, userId, f);
  const spec = sortSpec(sort);
  const size = f.limit ?? LIBRARY_PAGE_SIZE;
  const cursor = f.cursor === undefined ? null : decodeCursor(f.cursor);
  // Before the transaction: the model may take a moment, and a connection is not held for it.
  const pictures = await inThePictures(f, cursor, lookFor);
  const read = (tx: Kysely<Database>) => {
    let qb = inPlaylist(filtered(base(tx, userId, as?.ownerId), f), f);
    if (terms !== null) {
      // Only the entries whose media the search found; `h.points` ranks them.
      qb = qb.innerJoin(
        hitsTable(as?.ownerId ?? userId, terms, { within: f.in, pictures }).as("h"),
        (j) => j.onRef("h.media_id", "=", "e.media_id"),
      );
    }
    if (f.entry !== undefined) qb = qb.where("e.id", "=", f.entry);
    if (cursor !== null) {
      const op = spec.dir === "desc" ? sql`<` : sql`>`;
      qb = qb.where(
        sql<boolean>`(${spec.expr}, e.id) ${op} (${spec.cast(cursor.key)}, ${cursor.id}::uuid)`,
      );
    }
    const searched =
      terms === null
        ? []
        : [
            sql<number[]>`h.tiers`.as("tiers"),
            sql<number | null>`h.still`.as("still"),
            sql<number | null>`h.still_at`.as("still_at"),
          ];
    return (qb as SelectQueryBuilder<Database, never, object>)
      .select([
        ...ENTRY_COLUMNS,
        "e.rendition_id",
        ...searched,
        (spec.keyExpr ?? spec.expr).as("sort_key"),
      ] as never)
      .orderBy(sql`${spec.expr} ${sql.raw(spec.dir)}`)
      .orderBy(sql`e.id ${sql.raw(spec.dir)}`)
      .limit(size + 1)
      .execute()
      .catch(badCursorKey);
  };
  // A search's page also says where each entry matched, under the same bound.
  const pageOf = async (tx: Kysely<Database>) => {
    const typed = (await read(tx)) as unknown as PageRow[];
    const pageRows = typed.slice(0, size);
    const matches =
      terms === null
        ? null
        : await matchesFor(
            tx,
            as?.ownerId ?? userId,
            terms,
            pageRows.map((r) => ({
              media_id: r.media_id,
              title: r.title ?? r.video_id,
              channel: r.channel ?? r.uploader,
              tiers: r.tiers ?? [],
              still: stillOf(r),
            })),
          );
    return { typed, pageRows, matches };
  };
  const { typed, pageRows, matches } =
    terms === null ? await pageOf(db) : await underSearchTimeout(db, pageOf);
  const last = pageRows.at(-1);
  const own = as === undefined;
  const menuFacts = await menuFactsFor(db, userId, pageRows, own);
  return {
    entries: pageRows.map((r) => {
      const entry = { ...toEntry(r, own), ...menuFacts(r) };
      if (matches === null) return entry;
      const hits = matches.get(r.media_id) ?? [];
      return { ...entry, matches: hits, match: beyondNames(hits) };
    }),
    nextCursor:
      typed.length > size && last !== undefined
        ? encodeCursor({ key: keyOf(last.sort_key), id: last.id, pictures: pictures !== null })
        : null,
  };
}

/** The columns `toEntry` needs, on `base`'s aliases. */
export const ENTRY_COLUMNS = [
  "e.id",
  "e.media_id",
  "e.added_at",
  ...EDITED_COLUMNS,
  "m.video_id",
  "m.extractor",
  "m.uploader",
  // Aliased: the item query also selects m.webpage_url itself.
  "m.webpage_url as page_url",
  "m.upload_date",
  "m.duration",
  "m.thumbnail_key",
  "m.preview_key",
  "r.size_bytes",
  "r.container",
  "r.video_codec",
  "r.sponsor_label",
  "p.name as profile_name",
  "p.user_id as profile_owner",
  "wp.position_s",
  "wp.duration_s",
  "wp.watched",
  "e.kept",
  "e.subscription_id",
  sql<string | null>`(SELECT s.title FROM subscriptions s WHERE s.id = e.subscription_id)`.as(
    "subscription_title",
  ),
  // Whether retention may remove it, so Keep matters (null without a subscription).
  sql<boolean | null>`(SELECT s.keep_last IS NOT NULL OR s.delete_watched_after_days IS NOT NULL
    FROM subscriptions s WHERE s.id = e.subscription_id)`.as("subscription_has_retention"),
  sql<
    string[]
  >`coalesce((SELECT array_agg(t.tag ORDER BY t.tag) FROM entry_tags t WHERE t.entry_id = e.id), '{}')`.as(
    "tags",
  ),
] as const;

export interface EntryRow {
  id: string;
  media_id: string;
  added_at: Date;
  title: string | null;
  video_id: string;
  extractor: string;
  channel: string | null;
  channel_id: string | null;
  /** Whose channels it is in: its own site's, unless the owner moved it to another's. */
  channel_extractor: string;
  uploader: string | null;
  page_url: string | null;
  upload_date: string | null;
  duration: number | null;
  thumbnail_key: string | null;
  preview_key: string | null;
  size_bytes: string;
  container: string | null;
  video_codec: string | null;
  sponsor_label: SponsorBlockLabel | null;
  profile_name: string | null;
  /** Whose the profile is: null for a built-in one. */
  profile_owner: string | null;
  position_s: number | null;
  duration_s: number | null;
  watched: boolean | null;
  kept: boolean;
  subscription_id: string | null;
  subscription_title: string | null;
  subscription_has_retention: boolean | null;
  tags: string[];
  /** With a search: every tier its media matched in, and the still that did (`hitsTable`). */
  tiers?: number[];
  still?: number | null;
  still_at?: number | null;
  sort_key: unknown;
}

/** A library page's row: an entry's, and its file, for the tile's SponsorBlock refetch. */
type PageRow = EntryRow & { rendition_id: string };

/** The still a search found a row by, where its entry serves it (docs/library.md "Scrub previews"). */
function stillOf(r: PageRow): MatchedRow["still"] {
  if (r.still == null) return null;
  const perGrid = STILL_GRID * STILL_GRID;
  return {
    gridUrl: `/api/library/${r.id}/scrub/${String(Math.floor(r.still / perGrid))}`,
    at: r.still % perGrid,
    start: r.still_at ?? 0,
  };
}

/** A hand-made cursor whose key does not cast to the sort's type (22007, 22P02) is 400. */
function badCursorKey(err: unknown): never {
  const code = (err as { code?: string }).code;
  if (code === "22007" || code === "22P02" || code === "22008") {
    throw new ApiError("bad_request", "not a valid cursor");
  }
  throw err;
}

const keyOf = (v: unknown): Cursor["key"] =>
  v instanceof Date ? v.toISOString() : typeof v === "number" || typeof v === "string" ? v : null;

/** The contract's entry; `own` false blanks what is the owner's alone (tags, Keep, subscription). */
export function toEntry(r: EntryRow, own = true): LibraryEntry {
  return {
    id: r.id,
    mediaId: r.media_id,
    title: r.title ?? r.video_id,
    // The site's own name when it names neither a channel nor an uploader.
    channel: r.channel ?? r.uploader ?? platformName(r.extractor, r.page_url),
    uploadDate: dashed(r.upload_date),
    duration: r.duration,
    thumbnailUrl: thumbnailUrl(`/api/library/${r.id}/thumbnail`, r.thumbnail_key),
    previewUrl: thumbnailUrl(`/api/library/${r.id}/preview`, r.preview_key),
    hasVideo: r.video_codec !== null,
    profileName: r.profile_name,
    origin: originOf(r.extractor),
    sizeBytes: Number(r.size_bytes),
    container: r.container,
    addedAt: r.added_at.toISOString(),
    progress:
      r.position_s === null || r.duration_s === null
        ? null
        : { position: r.position_s, duration: r.duration_s, watched: r.watched ?? false },
    tags: own ? r.tags : [],
    kept: own && r.kept,
    subscription:
      !own || r.subscription_id === null
        ? null
        : {
            id: r.subscription_id,
            title: r.subscription_title,
            hasRetention: r.subscription_has_retention ?? false,
          },
    channelKey: channelKey(r.channel_extractor, r.channel_id, r.channel ?? r.uploader),
    sponsorLabel: r.sponsor_label,
  };
}
