import type { Kysely } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import { dispatchFor, queueDownload, type DownloadContext } from "../downloads/dispatch.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import { getProfile } from "../downloads/profiles.ts";
import { versionRevision } from "./versions.ts";

const ACTIVE = ["queued", "running"] as const;

/** The caller's own entry, with what fetching its video again needs; `not_found` otherwise. */
async function entryToRefetch(db: Kysely<Database>, userId: string, entryId: string) {
  const row = await db
    .selectFrom("library_entries as e")
    .innerJoin("media as m", "m.id", "e.media_id")
    .innerJoin("renditions as r", "r.id", "e.rendition_id")
    .select([
      "e.id",
      "e.subscription_id",
      "m.extractor",
      "m.video_id",
      "m.title",
      "m.webpage_url",
      "r.profile_id",
    ])
    .where("e.id", "=", entryId)
    .where("e.user_id", "=", userId)
    .executeTakeFirst();
  if (row === undefined) throw new ApiError("not_found", "no such library entry");
  return row;
}

/**
 * Fetches the caller's own entry's video again (docs/library.md "Versions"): a download of its
 * profile at the profile's current revision, under a revision of its own, so it always fetches;
 * when it lands, the copy becomes the entry's current version and the one before stays as another.
 * It runs as any download does, with the caller's saved logins, in their Downloads. 404 for anyone
 * else's entry; 409 for one with nowhere to fetch from (an upload, its format gone) or a refetch
 * already on its way.
 */
export async function requestRefetch(
  ctx: DownloadContext | undefined,
  db: Kysely<Database>,
  userId: string,
  entryId: string,
): Promise<string> {
  const entry = await entryToRefetch(db, userId, entryId);
  if (ctx === undefined) throw new ApiError("unavailable", "downloads are not available");
  if (entry.webpage_url === null || entry.profile_id === null || entry.extractor === "upload") {
    throw new ApiError("conflict", "this video can't be fetched again");
  }
  const profile = await getProfile(db, entry.profile_id);
  if (profile === undefined) throw new ApiError("conflict", "this video's format is gone");
  const busy = await db
    .selectFrom("downloads")
    .select("id")
    .where("version_for_entry_id", "=", entry.id)
    .where("state", "in", ACTIVE)
    .executeTakeFirst();
  if (busy !== undefined)
    throw new ApiError("conflict", "this video is already being fetched again");
  const url = entry.webpage_url;
  const out = await db.transaction().execute((tx) =>
    queueDownload(tx, {
      userId,
      requestId: null,
      extractor: entry.extractor,
      videoId: entry.video_id,
      url,
      title: entry.title,
      profile,
      subscriptionId: entry.subscription_id,
      revision: versionRevision(profile.revision),
      versionForEntryId: entry.id,
    }),
  );
  if (out.downloadId === null)
    throw new ApiError("conflict", "this video is already being fetched");
  await publishDownloadEvent(db, { kind: "state", downloadId: out.downloadId, userId });
  await dispatchFor(ctx, userId);
  return out.downloadId;
}
