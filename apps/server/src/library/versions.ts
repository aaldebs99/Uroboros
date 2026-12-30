import type { EntryVersion } from "@uroboros/contract";
import { sql, type Kysely, type Transaction } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";

/**
 * Versions (docs/library.md "Versions"): a library entry plays one rendition, its current version
 * (`library_entries.rendition_id`); a refetch stores another copy under a revision of its own and
 * makes it the entry's current one, keeping the one before in `entry_versions` to switch back to.
 */

const VERSION = "~v-";

/**
 * A refetch's revision: the profile's, marked as a version and made unique by the time, so no
 * fetch key names it (a refetch always fetches) and the copies never collide.
 */
export function versionRevision(revision: string): string {
  // A version's revision is its base's: refetching a version refetches the profile's revision.
  const base = revision.split(VERSION)[0] ?? revision;
  return `${base}${VERSION}${Date.now().toString(36)}`;
}

/**
 * The `LIKE` pattern of `revision`'s versions: a download of `revision` takes a rendition stored
 * under it or under one of these, the newest first (a later download gets the newest copy).
 * Revisions are hex, so the pattern needs no escaping.
 */
export const versionsOf = (revision: string): string => `${revision}${VERSION}%`;

/**
 * The `LIKE` pattern of the versions no download takes, their revision marked further: a
 * broadcast's part stopped early (a refetch of a live video: `stoppedRevision` in
 * worker/fetchLive.ts), so a later download records the broadcast anew, or a better copy that came
 * out lower than the one it was to replace (`REJECTED`), until the reaper takes it. A version's own
 * time has no `~`.
 */
export const partsOf = (revision: string): string => `${versionsOf(revision)}~%`;

/** The mark on a better copy that came out lower than the stored one (`partsOf`). */
export const REJECTED = "~lower";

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

/**
 * Makes `renditionId` the entry's current version, keeping the one it played as another. Answers
 * false when the entry is gone (the copy then belongs to no one, and the reaper takes it), or when
 * another of the person's entries plays that copy already (a person has a copy once): that entry
 * keeps it, and this one stays as it was.
 */
export async function addVersion(
  tx: Transaction<Database>,
  entryId: string,
  renditionId: string,
): Promise<boolean> {
  const entry = await tx
    .selectFrom("library_entries")
    .select(["id", "user_id", "rendition_id"])
    .where("id", "=", entryId)
    .forUpdate()
    .executeTakeFirst();
  if (entry === undefined) return false;
  if (entry.rendition_id === renditionId) return true;
  // A person has a copy once: another of their entries playing it (added from a share) keeps it.
  const other = await tx
    .selectFrom("library_entries")
    .select("id")
    .where("user_id", "=", entry.user_id)
    .where("rendition_id", "=", renditionId)
    .executeTakeFirst();
  if (other !== undefined) return false;
  await tx
    .insertInto("entry_versions")
    .values({ entry_id: entryId, rendition_id: entry.rendition_id })
    .onConflict((oc) => oc.doNothing())
    .execute();
  await tx
    .deleteFrom("entry_versions")
    .where("entry_id", "=", entryId)
    .where("rendition_id", "=", renditionId)
    .execute();
  await tx
    .updateTable("library_entries")
    .set({ rendition_id: renditionId })
    .where("id", "=", entryId)
    .execute();
  return true;
}

/** The entry's versions, newest first, its current one marked; for its owner's item. */
export async function entryVersions(
  db: Kysely<Database>,
  entryId: string,
  current: string,
): Promise<EntryVersion[]> {
  const rows = await db
    .selectFrom("renditions as r")
    .innerJoin("media as m", "m.id", "r.media_id")
    .select([
      "r.id",
      sql<string | null>`coalesce(r.title, m.title)`.as("title"),
      "r.created_at",
      "r.width",
      "r.height",
      "r.size_bytes",
    ])
    .where((eb) =>
      eb.or([
        eb("r.id", "=", current),
        eb(
          "r.id",
          "in",
          eb.selectFrom("entry_versions").select("rendition_id").where("entry_id", "=", entryId),
        ),
      ]),
    )
    .orderBy("r.created_at", "desc")
    .orderBy("r.id", "desc")
    .execute();
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    fetchedAt: new Date(r.created_at).toISOString(),
    width: r.width,
    height: r.height,
    sizeBytes: Number(r.size_bytes),
    current: r.id === current,
  }));
}

/** The caller's own entry, locked, with its current version; `not_found` otherwise. */
async function ownEntryForUpdate(tx: Transaction<Database>, userId: string, entryId: string) {
  const entry = await tx
    .selectFrom("library_entries")
    .select(["id", "rendition_id"])
    .where("id", "=", entryId)
    .where("user_id", "=", userId)
    .forUpdate()
    .executeTakeFirst();
  if (entry === undefined) throw new ApiError("not_found", "no such entry");
  return entry;
}

const isVersion = async (tx: Transaction<Database>, entryId: string, renditionId: string) =>
  (await tx
    .selectFrom("entry_versions")
    .select("rendition_id")
    .where("entry_id", "=", entryId)
    .where("rendition_id", "=", renditionId)
    .executeTakeFirst()) !== undefined;

const playedElsewhere = () =>
  new ApiError("conflict", "another of your library's entries plays that copy");

/** Makes one of the entry's versions its current one (PUT /api/library/{id}/version). */
export async function setVersion(
  db: Kysely<Database>,
  userId: string,
  entryId: string,
  versionId: string,
): Promise<void> {
  await db.transaction().execute(async (tx) => {
    const entry = await ownEntryForUpdate(tx, userId, entryId);
    if (entry.rendition_id === versionId) return;
    if (!(await isVersion(tx, entryId, versionId))) {
      throw new ApiError("not_found", "no such version of this entry");
    }
    if (!(await addVersion(tx, entryId, versionId))) throw playedElsewhere();
  });
}

/**
 * Removes one of the entry's versions (DELETE /api/library/{id}/versions/{versionId}); the current
 * one's place goes to the newest left. Its file goes once nothing plays or keeps it, and with it
 * the clips and copies without sponsors made from it, and the links sharing them (the confirm
 * says so). The only version can't go: removing the entry does that.
 */
export async function deleteVersion(
  db: Kysely<Database>,
  userId: string,
  entryId: string,
  versionId: string,
): Promise<void> {
  await db.transaction().execute(async (tx) => {
    const entry = await ownEntryForUpdate(tx, userId, entryId);
    if (entry.rendition_id !== versionId) {
      if (!(await isVersion(tx, entryId, versionId))) {
        throw new ApiError("not_found", "no such version of this entry");
      }
      await tx
        .deleteFrom("entry_versions")
        .where("entry_id", "=", entryId)
        .where("rendition_id", "=", versionId)
        .execute();
      return;
    }
    const next = await tx
      .selectFrom("entry_versions as v")
      .innerJoin("renditions as r", "r.id", "v.rendition_id")
      .select("v.rendition_id")
      .where("v.entry_id", "=", entryId)
      // A copy another of their entries plays can't be this one's too.
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom("library_entries as e")
              .select("e.id")
              .where("e.user_id", "=", userId)
              .whereRef("e.rendition_id", "=", "v.rendition_id"),
          ),
        ),
      )
      .orderBy("r.created_at", "desc")
      .orderBy("r.id", "desc")
      .executeTakeFirst();
    if (next === undefined) {
      const others = await tx
        .selectFrom("entry_versions")
        .select("rendition_id")
        .where("entry_id", "=", entryId)
        .where("rendition_id", "!=", versionId)
        .executeTakeFirst();
      throw others === undefined
        ? new ApiError("conflict", "this is the entry's only version: remove the entry instead")
        : new ApiError("conflict", "your library's other entries play all its other versions");
    }
    if (!(await addVersion(tx, entryId, next.rendition_id))) throw playedElsewhere();
    await tx
      .deleteFrom("entry_versions")
      .where("entry_id", "=", entryId)
      .where("rendition_id", "=", versionId)
      .execute();
  });
}

/**
 * An automatic refetch's better copy (docs/automation.md "A better copy") takes the place of `old`
 * for everyone whose entry plays it. An entry with a clip or a copy without sponsors cut from `old`
 * keeps it as a version, so neither (nor a link sharing the clip) goes with the file, and so does
 * one that keeps versions already (its person chose `old`, switching back to it, say); every other
 * entry lets it go to the reaper. Its SponsorBlock segments are its own: the old copy's times may
 * not fit it (a trimmed video, a profile that cuts the file), and a copy whose lookup failed is
 * asked again by the quiet refresh. Answers how many entries moved.
 */
export async function replaceRendition(
  tx: Transaction<Database>,
  old: string,
  renditionId: string,
): Promise<number> {
  const moved = await tx
    .updateTable("library_entries")
    .set({ rendition_id: renditionId })
    .where("rendition_id", "=", old)
    // A person has a copy once: whoever has the new one already keeps this entry as it is.
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("library_entries as mine")
            .select("mine.id")
            .where("mine.rendition_id", "=", renditionId)
            .whereRef("mine.user_id", "=", "library_entries.user_id"),
        ),
      ),
    )
    .returning("id")
    .execute();
  if (moved.length > 0) {
    const ids = moved.map((e) => e.id);
    await tx
      .insertInto("entry_versions")
      .columns(["entry_id", "rendition_id"])
      .expression((eb) =>
        eb
          .selectFrom("exports")
          .select(["entry_id", "rendition_id"])
          .distinct()
          .where("rendition_id", "=", old)
          .where("entry_id", "in", ids),
      )
      .onConflict((oc) => oc.doNothing())
      .execute();
    // Someone who keeps versions chose the one playing (switched back to it, say): it stays one.
    await tx
      .insertInto("entry_versions")
      .columns(["entry_id", "rendition_id"])
      .expression((eb) =>
        eb
          .selectFrom("entry_versions as v")
          .select(["v.entry_id", sql<string>`${old}::uuid`.as("rendition_id")])
          .distinct()
          .where("v.entry_id", "in", ids),
      )
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
  return moved.length;
}
