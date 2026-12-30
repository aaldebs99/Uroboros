import { Chapter, type LibraryItem } from "@uroboros/contract";
import { sql, type Kysely } from "kysely";
import { z } from "zod";
import type { Database } from "../db/schema.ts";
import { ApiError } from "../api/errors.ts";
import { playlistsHolding } from "../playlists/listing.ts";
import { visibleEntry } from "../sharing/access.ts";
import { eff } from "./edits.ts";
import { detailsFacts, type DetailsRow } from "./ownDetails.ts";
import { base, ENTRY_COLUMNS, toEntry, type EntryRow } from "./query.ts";
import { sponsorBlockOf } from "./preferences.ts";
import { refetchSource } from "./skipRefetch.ts";
import { sponsorSegmentsFor } from "./sponsorSegments.ts";
import { streamUrl } from "./thumbnailUrl.ts";
import { entryVersions } from "./versions.ts";
import { playbackFacts, type RenditionPlayback } from "../transcode/itemFacts.ts";
import { scrubUrlOf } from "../previews/scrubRoutes.ts";

const Chapters = z.array(Chapter);

/**
 * An entry with what its page and player need: the caller's own, or one a share reaches them
 * with (docs/sharing.md), which shows none of the owner's tags, Keep, subscription or playlists.
 * Anything else is 404.
 */
export async function getItem(
  db: Kysely<Database>,
  userId: string,
  entryId: string,
  maxShort: number,
): Promise<LibraryItem> {
  const seen = await visibleEntry(db, { userId }, entryId);
  const row = (await base(db, userId, seen.user_id)
    .where("e.id", "=", entryId)
    .select([
      ...ENTRY_COLUMNS,
      eff.description.as("description"),
      eff.edited.as("edited"),
      "m.title as site_title",
      "m.description as site_description",
      sql<string | null>`coalesce(m.channel, m.uploader)`.as("site_channel"),
      "m.chapters",
      "m.webpage_url",
      "m.uploaded_by",
      "e.rendition_id",
      "r.storage_key",
      "r.profile_id",
      "r.skip_segments",
      "r.sponsor_highlight",
      "r.audio_codec",
      "r.video_codecs",
      "r.audio_codecs",
      "r.width",
      "r.height",
    ] as never)
    .executeTakeFirst()) as
    | (EntryRow &
        DetailsRow & {
          description: string | null;
          chapters: unknown;
          webpage_url: string | null;
          uploaded_by: string | null;
          rendition_id: string;
          storage_key: string;
          profile_id: string | null;
          skip_segments: unknown;
          sponsor_highlight: number | null;
          audio_codec: string | null;
        } & RenditionPlayback)
    | undefined;
  if (row === undefined) throw new ApiError("not_found", "no such library entry");
  const [subs, sources, playlists, refetchable, sponsorBlock, scrubUrl, versions] =
    await Promise.all([
      db
        .selectFrom("subtitles")
        .select(["id", "lang", "name", "automatic"])
        .where("media_id", "=", row.media_id)
        .orderBy("automatic")
        .orderBy("lang")
        .execute(),
      seen.own ? youtubePlaylists(db, userId, row) : [],
      seen.own ? playlistsHolding(db, userId, entryId) : [],
      seen.own ? refetchSource(db, row.rendition_id).then((s) => s !== null) : false,
      sponsorBlockOf(db, userId),
      scrubUrlOf(db, row.media_id, `/api/library/${entryId}`),
      seen.own ? entryVersions(db, entryId, row.rendition_id) : [],
    ]);
  const chapters = Chapters.safeParse(row.chapters);
  return {
    ...toEntry(row, seen.own),
    description: row.description,
    chapters: chapters.success ? chapters.data : [],
    // An audio file (no video stream; cover art isn't one) goes by the audio choice.
    sponsorSegments: sponsorSegmentsFor(row.skip_segments, sponsorBlock, row.video_codec === null),
    sponsorHighlight: row.sponsor_highlight,
    sponsorSegmentsRefetchable: refetchable,
    subtitles: subs.map((s) => ({ ...s, url: `/api/library/${entryId}/subtitles/${s.id}` })),
    streamUrl: streamUrl(`/api/library/${entryId}/stream`, row.storage_key),
    scrubUrl,
    webpageUrl: row.webpage_url,
    sources,
    playlists,
    videoCodec: row.video_codec,
    audioCodec: row.audio_codec,
    playbackUrl: `/api/library/${entryId}/playback`,
    sharedBy: seen.own ? null : seen.owner_name,
    refetchable:
      seen.own &&
      canRefetch(
        row.extractor,
        row.webpage_url,
        row.profile_name !== null,
        row.profile_owner,
        userId,
      ),
    versions,
    ...detailsFacts(row, userId, seen.own),
    ...playbackFacts(row, maxShort),
  };
}

/**
 * Whether `userId` can fetch an entry's video again (docs/library.md "Versions"): one from a site,
 * by a format profile that still exists and is built in or theirs (an entry added from a share
 * may play a copy made with the sharer's own profile); an upload has nowhere to come from.
 */
export const canRefetch = (
  extractor: string,
  webpageUrl: string | null,
  hasProfile: boolean,
  profileOwner: string | null,
  userId: string,
): boolean =>
  extractor !== "upload" &&
  webpageUrl !== null &&
  hasProfile &&
  (profileOwner === null || profileOwner === userId);

/** The caller's YouTube playlists holding this video. */
function youtubePlaylists(
  db: Kysely<Database>,
  userId: string,
  row: { extractor: string; video_id: string },
) {
  return db
    .selectFrom("source_items as si")
    .innerJoin("sources as s", "s.id", "si.source_id")
    .innerJoin("user_sources as us", (j) =>
      j.onRef("us.source_id", "=", "s.id").on("us.user_id", "=", userId),
    )
    .where("si.extractor", "=", row.extractor)
    .where("si.video_id", "=", row.video_id)
    .select(["s.id", "s.title"])
    .execute();
}
