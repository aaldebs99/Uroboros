import { probe, type VideoInfo } from "@uroboros/ytdlp";
import { toDownloadError } from "../downloads/errors.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import { argsOf, getProfile, ytdlpArgsFor, type ProfileRow } from "../downloads/profiles.ts";
import type { RefetchJob } from "../downloads/queues.ts";
import { sameSource, storedFingerprint } from "../library/fingerprint.ts";
import { entryToRefetch, queueVersion } from "../library/refetch.ts";
import type { WorkerDeps } from "./deps.ts";
import { withLoginsOf } from "./logins.ts";
import { ytdlpOptions } from "./probe.ts";
import { fingerprintOf } from "./sourceFingerprint.ts";

/**
 * yt-dlp's answer for the one video at `url`, as a download with `profile` would take it now (its
 * format selector and order), signed in as `userId`; null for anything but a video.
 */
export async function probeAsProfile(
  deps: WorkerDeps,
  userId: string,
  url: string,
  profile: ProfileRow,
): Promise<VideoInfo | null> {
  const { extraArgs } = ytdlpArgsFor(argsOf(profile));
  const signed = await withLoginsOf(deps, userId);
  const info = await probe(url, {
    ...ytdlpOptions(signed),
    flat: false,
    format: profile.format,
    extraArgs,
  });
  return info.kind === "video" ? info : null;
}

type Outcome = "queued" | "same" | "failed";

/**
 * The probe queue's `refetch` jobs (docs/library.md "Versions"): a person's Refetch. Unless
 * `force`, the site is asked first what the entry's profile would fetch now, and when every source
 * format is the same file its current version was fetched from, nothing is: the `refetch` event
 * says so, for a Fetch anyway. Otherwise the new version is queued. A copy with no fingerprint (one
 * fetched before they were kept) can't be compared, and is fetched again.
 */
export function refetchEntryProcessor(deps: WorkerDeps) {
  return async (job: { data: RefetchJob }): Promise<void> => {
    const { entryId, userId } = job.data;
    const tell = (outcome: Outcome, error: string | null = null) =>
      publishDownloadEvent(deps.db, { kind: "refetch", userId, entryId, outcome, error });
    let entry;
    try {
      entry = await entryToRefetch(deps.db, userId, entryId);
    } catch {
      return; // Removed meanwhile.
    }
    const url = entry.webpage_url;
    const profile =
      entry.profile_id === null ? undefined : await getProfile(deps.db, entry.profile_id);
    if (url === null || profile === undefined) {
      await tell("failed", "this video can't be fetched again");
      return;
    }
    const stored = storedFingerprint(entry.source_formats);
    if (job.data.force !== true && stored !== null) {
      try {
        const info = await probeAsProfile(deps, userId, url, profile);
        const now = info === null ? null : await fingerprintOf(deps, info, entry.extractor);
        if (sameSource(stored, now)) {
          await tell("same");
          return;
        }
      } catch (err) {
        deps.logger.info({ err, entryId }, "asking the site before a refetch failed");
        await tell("failed", toDownloadError(err).message);
        return;
      }
    }
    const queued = await queueVersion(deps, { ...entry, webpage_url: url }, profile, userId);
    await tell(queued ? "queued" : "failed", queued ? null : "it's being fetched again already");
  };
}
