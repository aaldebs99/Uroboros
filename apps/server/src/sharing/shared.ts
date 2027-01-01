import type {
  LibraryPage,
  LibrarySort,
  PlaylistDetail,
  SharedDetail,
  SharedWithMe,
} from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { ApiError } from "../api/errors.ts";
import { listLibraryPage, type LibraryFilters } from "../library/query.ts";
import { playlistEntryIds } from "../playlists/listing.ts";
import { copyEntries } from "../playlists/store.ts";
import { shareFor, sharesReaching, type LiveShare } from "./access.ts";
import { addManyToLibrary } from "./add.ts";
import { clipSharesReaching, type LiveClipShare } from "./clipAccess.ts";
import { clipFacts } from "./clipShares.ts";
import { describeTarget } from "./targets.ts";

type Db = Kysely<Database>;

/** A clip share reaching someone, as their list shows it (docs/sharing.md#clips). */
export async function clipShared(db: Db, s: LiveClipShare): Promise<SharedWithMe> {
  const facts = await clipFacts(db, s.ownerId, s.exportId);
  return {
    shareId: s.id,
    kind: "clip",
    id: s.exportId,
    title: facts.title,
    thumbnailUrl: facts.thumbnailUrl,
    previewUrl: null,
    hasVideo: facts.hasVideo,
    count: null,
    owner: s.ownerName,
    sharedAt: s.sharedAt.toISOString(),
    expiresAt: s.expiresAt === null ? null : s.expiresAt.toISOString(),
    sponsorLabel: facts.sponsorLabel,
  };
}

/**
 * Everything shared with the caller and still live, newest change first (Shared › With me): with
 * `clips` on, the clips shared with them on their own too.
 */
export async function listSharedWithMe(
  db: Db,
  userId: string,
  clips = true,
): Promise<SharedWithMe[]> {
  const [shares, clipShares] = await Promise.all([
    sharesReaching(db, { userId }),
    clips ? clipSharesReaching(db, userId) : Promise.resolve([]),
  ]);
  const things = await Promise.all(
    shares.map(async (s) => {
      const facts = await describeTarget(db, s.ownerId, s.target.kind, s.target.id);
      return {
        shareId: s.id,
        kind: s.target.kind,
        id: s.target.id,
        title: facts.title,
        thumbnailUrl: facts.thumbnailUrl,
        previewUrl: facts.previewUrl,
        hasVideo: facts.hasVideo,
        count: facts.count,
        owner: s.ownerName,
        sharedAt: s.sharedAt.toISOString(),
        expiresAt: s.expiresAt === null ? null : s.expiresAt.toISOString(),
        sponsorLabel: facts.sponsorLabel,
      };
    }),
  );
  const clipped = await Promise.all(clipShares.map((s) => clipShared(db, s)));
  return [...things, ...clipped].sort((a, b) => b.sharedAt.localeCompare(a.sharedAt));
}

async function reaching(db: Db, userId: string, shareId: string): Promise<LiveShare> {
  const share = await shareFor(db, { userId }, shareId);
  if (share === undefined) throw new ApiError("not_found", "this is no longer shared with you");
  return share;
}

export async function sharedDetail(db: Db, userId: string, shareId: string): Promise<SharedDetail> {
  const s = await reaching(db, userId, shareId);
  const facts = await describeTarget(db, s.ownerId, s.target.kind, s.target.id);
  return {
    shareId: s.id,
    kind: s.target.kind,
    id: s.target.id,
    title: facts.title,
    description: facts.description,
    owner: s.ownerName,
    count: facts.count,
  };
}

/** The library filter that narrows the owner's entries to what a share holds. */
export function filterFor(target: LiveShare["target"]): LibraryFilters {
  switch (target.kind) {
    case "entry":
      return { entry: target.id };
    case "playlist":
      return { playlist: target.id };
    case "youtube":
      return { source: target.id };
  }
}

/** A page of what a share holds, in the playlist's order, with the caller's own progress. */
export async function sharedEntries(
  db: Db,
  userId: string,
  shareId: string,
  page: { cursor?: string | undefined; sort?: LibrarySort | undefined },
): Promise<LibraryPage> {
  const s = await reaching(db, userId, shareId);
  return listLibraryPage(
    db,
    userId,
    { ...filterFor(s.target), ...page },
    { as: { ownerId: s.ownerId } },
  );
}

/** Save as my playlist: every video of a shared playlist into the caller's library, in order. */
export async function saveShared(db: Db, userId: string, shareId: string): Promise<PlaylistDetail> {
  const s = await reaching(db, userId, shareId);
  if (s.target.kind === "entry") {
    throw new ApiError("conflict", "a shared video is kept with Add to my library");
  }
  const kind = s.target.kind === "playlist" ? "manual" : "youtube";
  const theirs = await playlistEntryIds(db, s.ownerId, { kind, id: s.target.id });
  const facts = await describeTarget(db, s.ownerId, s.target.kind, s.target.id);
  return copyEntries(db, userId, facts.title, await addManyToLibrary(db, userId, theirs));
}
