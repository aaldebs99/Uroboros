import type { Kysely } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import { dispatchFor, queueDownload, type DownloadContext } from "../downloads/dispatch.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import { getProfile, type ProfileRow } from "../downloads/profiles.ts";
import { versionRevision } from "./versions.ts";

const ACTIVE = ["queued", "running"] as const;

/** The caller's own entry, with what fetching its video again needs; `not_found` otherwise. */
export async function entryToRefetch(db: Kysely<Database>, userId: string, entryId: string) {
  const row = await db
    .selectFrom("library_entries as e")
    .innerJoin("media as m", "m.id", "e.media_id")
    .innerJoin("renditions as r", "r.id", "e.rendition_id")
    .select([
      "e.id",
      "e.subscription_id",
      "e.rendition_id",
      "m.extractor",
      "m.video_id",
      "m.title",
      "m.webpage_url",
      "r.profile_id",
      "r.source_formats",
    ])
    .where("e.id", "=", entryId)
    .where("e.user_id", "=", userId)
    .executeTakeFirst();
  if (row === undefined) throw new ApiError("not_found", "no such library entry");
  return row;
}

export type RefetchEntry = Awaited<ReturnType<typeof entryToRefetch>>;

/**
 * The profile a refetch of `entry` fetches with: its copy's, while that is built in or the
 * caller's own. An entry added from a share may play a copy made with the sharer's own profile,
 * which isn't theirs to use (their account's deletion takes it, and they may change it).
 */
export async function refetchProfile(
  db: Kysely<Database>,
  entry: RefetchEntry,
  userId: string,
): Promise<ProfileRow | undefined> {
  const profile = entry.profile_id === null ? undefined : await getProfile(db, entry.profile_id);
  return profile !== undefined && (profile.user_id === null || profile.user_id === userId)
    ? profile
    : undefined;
}

/** A refetch of `entryId` already on its way: its download queued or running. */
async function refetching(db: Kysely<Database>, entryId: string): Promise<boolean> {
  const busy = await db
    .selectFrom("downloads")
    .select("id")
    .where("version_for_entry_id", "=", entryId)
    .where("state", "in", ACTIVE)
    .executeTakeFirst();
  return busy !== undefined;
}

/** The refetch job's key: one per entry, so asking twice while it runs asks once. */
export const refetchJobKey = (entryId: string) => `refetch|${entryId}`;

/**
 * Refetch, as the caller asks it (docs/library.md "Versions"): a `refetch` job on the probe queue,
 * which asks the site first (only job consumers run yt-dlp) and fetches the video again as a new
 * version of the caller's own entry unless the site still has the same file, or `force`; a `refetch`
 * live event says how it went. 404 for anyone else's entry; 409 for one with nowhere to fetch from
 * (an upload, its format gone) or a refetch already on its way.
 */
export async function requestRefetch(
  ctx: DownloadContext | undefined,
  db: Kysely<Database>,
  userId: string,
  entryId: string,
  force = false,
): Promise<void> {
  const entry = await entryToRefetch(db, userId, entryId);
  if (ctx === undefined) throw new ApiError("unavailable", "downloads are not available");
  if (
    entry.webpage_url === null ||
    entry.extractor === "upload" ||
    (await refetchProfile(db, entry, userId)) === undefined
  ) {
    throw new ApiError("conflict", "this video can't be fetched again");
  }
  if (await refetching(db, entry.id)) {
    throw new ApiError("conflict", "this video is already being fetched again");
  }
  await ctx.queues.probe.add(
    "refetch",
    { entryId: entry.id, userId, force },
    { key: refetchJobKey(entry.id), attempts: 1 },
  );
}

/**
 * Queues the new version's download: the entry's profile as it is now, under a revision of its own
 * (so it always fetches), in the person's Downloads and signed in with their logins. False when a
 * refetch of it is on its way already.
 */
export async function queueVersion(
  ctx: DownloadContext,
  entry: RefetchEntry & { webpage_url: string },
  profile: ProfileRow,
  userId: string,
): Promise<boolean> {
  if (await refetching(ctx.db, entry.id)) return false;
  const out = await ctx.db.transaction().execute((tx) =>
    queueDownload(tx, {
      userId,
      requestId: null,
      extractor: entry.extractor,
      videoId: entry.video_id,
      url: entry.webpage_url,
      title: entry.title,
      profile,
      subscriptionId: entry.subscription_id,
      revision: versionRevision(profile.revision),
      versionForEntryId: entry.id,
    }),
  );
  if (out.downloadId === null) return false;
  await publishDownloadEvent(ctx.db, { kind: "state", downloadId: out.downloadId, userId });
  await dispatchFor(ctx, userId);
  return true;
}
