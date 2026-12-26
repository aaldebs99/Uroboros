import type { ShareKind, SponsorBlockLabel } from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { ApiError } from "../api/errors.ts";
import { eff } from "../library/edits.ts";
import { thumbnailUrl } from "../library/thumbnailUrl.ts";
import { getPlaylist } from "../playlists/listing.ts";
import { clipFacts } from "./clipShares.ts";

/** What a shared thing looks like from its owner's library. */
export interface TargetFacts {
  title: string;
  description: string | null;
  thumbnailUrl: string | null;
  /** A video's hover preview (docs/library.md); null for a playlist, or until it is made. */
  previewUrl: string | null;
  /** A video with a picture; false for a playlist. */
  hasVideo: boolean;
  /** A playlist's videos (the owner's); null for one video. */
  count: number | null;
  /** The entry whose thumbnail stands for it, if any has one. */
  coverEntryId: string | null;
  /** A video's SponsorBlock whole-video label; null for a playlist and a clip. */
  sponsorLabel: SponsorBlockLabel | null;
}

/** The entry id in a library thumbnail URL (`/api/library/<id>/thumbnail?v=<version>`). */
const coverOf = (url: string | null) =>
  /^\/api\/library\/([0-9a-f-]+)\/thumbnail(?:\?.*)?$/.exec(url ?? "")?.[1] ?? null;

/**
 * The facts of `ownerId`'s entry, manual playlist, YouTube playlist or clip (clipShares.ts); 404
 * when it is not theirs.
 */
export async function describeTarget(
  db: Kysely<Database>,
  ownerId: string,
  kind: ShareKind,
  id: string,
): Promise<TargetFacts> {
  if (kind === "entry") {
    // In the owner's own details (docs/library.md#your-own-details).
    const row = await db
      .selectFrom("library_entries as e")
      .innerJoin("media as m", "m.id", "e.media_id")
      .innerJoin("renditions as r", "r.id", "e.rendition_id")
      .leftJoin("media_edits as ed", (j) =>
        j.onRef("ed.media_id", "=", "e.media_id").onRef("ed.user_id", "=", "e.user_id"),
      )
      .select([
        eff.title.as("title"),
        "m.video_id",
        eff.description.as("description"),
        "m.thumbnail_key",
        "m.preview_key",
        "r.video_codec",
        "r.sponsor_label",
      ])
      .where("e.id", "=", id)
      .where("e.user_id", "=", ownerId)
      .executeTakeFirst();
    if (row === undefined) throw new ApiError("not_found", "no such library entry");
    return {
      title: row.title ?? row.video_id,
      description: row.description,
      thumbnailUrl: thumbnailUrl(`/api/library/${id}/thumbnail`, row.thumbnail_key),
      previewUrl: thumbnailUrl(`/api/library/${id}/preview`, row.preview_key),
      hasVideo: row.video_codec !== null,
      count: null,
      coverEntryId: row.thumbnail_key === null ? null : id,
      sponsorLabel: row.sponsor_label,
    };
  }
  if (kind === "clip") return clipFacts(db, ownerId, id);
  const playlist = await getPlaylist(db, ownerId, id);
  if (playlist.kind !== (kind === "playlist" ? "manual" : "youtube")) {
    throw new ApiError("not_found", "no such playlist");
  }
  return {
    title: playlist.name,
    description: playlist.description,
    thumbnailUrl: playlist.coverThumbnailUrl,
    previewUrl: null,
    hasVideo: false,
    count: playlist.count,
    coverEntryId: coverOf(playlist.coverThumbnailUrl),
    sponsorLabel: null,
  };
}
