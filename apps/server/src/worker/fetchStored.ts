import type { FetchJob } from "../downloads/queues.ts";
import { plainRevision } from "../downloads/ownCopy.ts";
import { partsOf, versionsOf } from "../library/versions.ts";
import type { WorkerDeps } from "./deps.ts";

/** The stored copies a fetch looks for (docs/downloads.md "Refetch"). */

/** The rendition this fetch stored under `revision` (its own, or a recording's stopped early). */
export async function existingRendition(deps: WorkerDeps, data: FetchJob, revision: string) {
  return deps.db
    .selectFrom("renditions as r")
    .innerJoin("media as m", "m.id", "r.media_id")
    .select(["r.id", "r.media_id"])
    .where("m.extractor", "=", data.extractor)
    .where("m.video_id", "=", data.videoId)
    .where("r.profile_id", "=", data.profileId)
    .where("r.profile_revision", "=", revision)
    .executeTakeFirst();
}

/**
 * A stored copy this fetch may take instead of running (a retry, or someone else's fetch
 * finished): its revision's, or the newest of its versions' (docs/library.md "Versions"). One with a
 * person's cookies takes the copy everyone has too, when there is one by now, and asks no site.
 */
export async function storedCopy(deps: WorkerDeps, data: FetchJob) {
  const revision = plainRevision(data.revision);
  return deps.db
    .selectFrom("renditions as r")
    .innerJoin("media as m", "m.id", "r.media_id")
    .select(["r.id", "r.media_id"])
    .where("m.extractor", "=", data.extractor)
    .where("m.video_id", "=", data.videoId)
    .where("r.profile_id", "=", data.profileId)
    .where((eb) =>
      eb.or([
        eb("r.profile_revision", "=", data.revision),
        eb("r.profile_revision", "=", revision),
        eb("r.profile_revision", "like", versionsOf(revision)),
      ]),
    )
    .where("r.profile_revision", "not like", partsOf(revision))
    .orderBy("r.created_at", "desc")
    .orderBy("r.id", "desc")
    .executeTakeFirst();
}
