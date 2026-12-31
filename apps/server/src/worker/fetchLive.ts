/**
 * A fetch of a live broadcast (docs/downloads.md "Live links"): yt-dlp records it from its start
 * until it ends, at most `LIVE_TIMEOUT_MS`. A recording that fails for good while its broadcast is
 * still on holds its downloads, queued and undispatched, until the broadcast ends: an end check
 * looks every `END_CHECK_EVERY_MS`, and once the broadcast is over the downloads fetch its VOD, a
 * new fetch with every attempt.
 */
import { notFromStart, probe } from "@uroboros/ytdlp";
import type { Transaction } from "kysely";
import type { Database } from "../db/schema.ts";
import { dispatchFor } from "../downloads/dispatch.ts";
import type { DownloadFailure } from "../downloads/errors.ts";
import { publishDownloadEvents } from "../downloads/events.ts";
import { bothRevisions, isOwnRevision } from "../downloads/ownCopy.ts";
import type { EndCheckJob, FetchJob } from "../downloads/queues.ts";
import { RequeueError } from "../jobs/errors.ts";
import { sendNotice } from "../notices/send.ts";
import { isOffline } from "../streams/offline.ts";
import type { WorkerDeps } from "./deps.ts";
import { withLoginsOf } from "./logins.ts";
import { ytdlpOptions } from "./probe.ts";

/** A recording longer than two days (a 24/7 stream) is stopped there, keeping what it has. */
export const LIVE_TIMEOUT_MS = 48 * 60 * 60 * 1000;
/** How often a held download asks whether its broadcast has ended. */
export const END_CHECK_EVERY_MS = 5 * 60 * 1000;
/** A broadcast still on after this long is waited for no more: its downloads go ahead. */
const MAX_END_WAIT_MS = 48 * 60 * 60 * 1000;

const ACTIVE = ["queued", "running"] as const;

/**
 * A recording stopped before its broadcast ended is a part of it, not its VOD: its rendition is
 * kept under a revision of its own, which no download's fetch key names, so a later download of
 * the broadcast records it anew rather than taking the part for it.
 */
export function stoppedRevision(revision: string): string {
  return `${revision}${STOPPED}${Date.now().toString(36)}`;
}
const STOPPED = "~stopped-";

/**
 * As a fetch settles one person: a copy of the broadcast takes the place of their entries for the
 * same video and profile kept from recordings stopped early, so they have it once, the newest such
 * entry (its tags and progress) carried over and any others dropped.
 */
export async function supersedeStopped(
  tx: Transaction<Database>,
  data: Pick<FetchJob, "profileId" | "revision">,
  rendition: { id: string; media_id: string },
  userId: string,
): Promise<void> {
  const stopped = await tx
    .selectFrom("library_entries as e")
    .innerJoin("renditions as r", "r.id", "e.rendition_id")
    .select("e.id")
    .where("e.user_id", "=", userId)
    .where("r.media_id", "=", rendition.media_id)
    .where("r.profile_id", "=", data.profileId)
    // Whichever of the two had their cookies.
    .where((eb) =>
      eb.or(
        bothRevisions(data.revision, userId).map((revision) =>
          eb("r.profile_revision", "like", `${revision}${STOPPED}%`),
        ),
      ),
    )
    .where("r.id", "<>", rendition.id)
    .orderBy("r.created_at", "desc")
    .execute();
  const kept = await tx
    .selectFrom("library_entries")
    .select("id")
    .where("user_id", "=", userId)
    .where("rendition_id", "=", rendition.id)
    .executeTakeFirst();
  // With an entry for this copy already, every stopped one goes; else the newest carries over.
  const carried = kept === undefined ? stopped[0] : undefined;
  const dropped = stopped.slice(kept === undefined ? 1 : 0).map((e) => e.id);
  if (dropped.length > 0)
    await tx.deleteFrom("library_entries").where("id", "in", dropped).execute();
  if (carried !== undefined) {
    await tx
      .updateTable("library_entries")
      .set({ rendition_id: rendition.id })
      .where("id", "=", carried.id)
      .execute();
  }
}

/** The end check's job key: one per held fetch. */
export const endCheckJobId = (fetchKey: string): string => `end|${fetchKey}`;

/** Whether this failure ends the fetch: not retried, or its last attempt. */
export function finalFailure(
  job: { data: FetchJob; attemptsMade: number; opts: { attempts?: number | undefined } },
  failure: DownloadFailure,
): boolean {
  // With a person's cookies, only a failure that isn't the site's answer is tried again; a refusal
  // (HTTP 403 and its like) is filed as `network`.
  const answered =
    isOwnRevision(job.data.revision) &&
    (failure.kind === "unknown" || failure.stderrTail.some((l) => /HTTP Error 4\d\d/.test(l)));
  return !failure.retry || answered || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

/**
 * After a live recording's failure: unless the fetch tries again, holds everyone waiting on it for
 * the broadcast's end instead of failing them, tells each owner, frees their slots, and queues the
 * end check. Whether it held them.
 */
export async function holdForEnd(
  deps: WorkerDeps,
  job: { data: FetchJob; attemptsMade: number; opts: { attempts?: number | undefined } },
  failure: DownloadFailure,
): Promise<boolean> {
  if (!finalFailure(job, failure)) return false;
  const { fetchKey, url } = job.data;
  const held = await deps.db
    .updateTable("downloads")
    .set({
      state: "queued",
      dispatched_at: null,
      started_at: null,
      end_wait_since: new Date(),
      error_kind: failure.kind,
      error_message: failure.message,
      stderr_tail: failure.stderrTail,
      attempts: job.attemptsMade + 1,
    })
    .where("fetch_key", "=", fetchKey)
    .where("state", "in", ACTIVE)
    .returning(["id", "user_id", "title", "video_id"])
    .execute();
  deps.logger.info({ fetchKey, held: held.length }, "live recording failed; held for its end");
  await publishDownloadEvents(
    deps.db,
    held.map((r) => ({ kind: "state", downloadId: r.id, userId: r.user_id })),
  );
  for (const r of held) {
    await sendNotice(
      { db: deps.db, notify: deps.queues.notify },
      {
        userId: r.user_id,
        topic: "recordings",
        message: {
          title: "Recording stopped",
          body: `${r.title ?? r.video_id} downloads from its VOD once the broadcast ends.`,
          path: "/downloads",
          tag: `end:${r.id}`,
        },
        urgency: "normal",
      },
    );
  }
  await deps.queues.probe.add(
    "end-check",
    { fetchKey, url },
    { key: endCheckJobId(fetchKey), delayMs: END_CHECK_EVERY_MS },
  );
  for (const userId of new Set(held.map((r) => r.user_id))) await dispatchFor(deps, userId);
  return true;
}

/** Whether the broadcast at `url` is still on, as its earliest waiter's logins see it. */
async function stillLive(deps: WorkerDeps, url: string, userId: string): Promise<boolean> {
  const signedIn = await withLoginsOf(deps, userId);
  try {
    const info = await probe(url, { ...ytdlpOptions(signedIn), liveFromStart: true });
    return info.kind === "video" && info.liveStatus === "is_live";
  } catch (err) {
    // Still on, with nothing to fetch from its start; or off, or anything else: the fetch says.
    if (notFromStart(err)) return true;
    if (!isOffline(err)) deps.logger.warn({ err, url }, "end check failed; letting it go ahead");
    return false;
  }
}

/**
 * The probe queue's `end-check` jobs: while the broadcast is on (and for at most two days), looks
 * again later; then lets the held downloads go ahead, each owner's next dispatch fetching the VOD.
 */
export function endCheckProcessor(deps: WorkerDeps) {
  return async (job: { data: EndCheckJob }): Promise<void> => {
    const { fetchKey, url } = job.data;
    const held = await deps.db
      .selectFrom("downloads")
      .select(["user_id", "end_wait_since"])
      .where("fetch_key", "=", fetchKey)
      .where("state", "=", "queued")
      .where("end_wait_since", "is not", null)
      .orderBy("created_at")
      .execute();
    const first = held[0];
    if (first === undefined) return;
    const since = first.end_wait_since === null ? Date.now() : first.end_wait_since.getTime();
    if (Date.now() - since < MAX_END_WAIT_MS && (await stillLive(deps, url, first.user_id))) {
      throw new RequeueError(END_CHECK_EVERY_MS);
    }
    const released = await deps.db
      .updateTable("downloads")
      .set({ end_wait_since: null })
      .where("fetch_key", "=", fetchKey)
      .where("state", "=", "queued")
      .where("end_wait_since", "is not", null)
      .returning(["id", "user_id"])
      .execute();
    deps.logger.info({ fetchKey, released: released.length }, "broadcast ended; fetching its VOD");
    await publishDownloadEvents(
      deps.db,
      released.map((r) => ({ kind: "state", downloadId: r.id, userId: r.user_id })),
    );
    for (const userId of new Set(released.map((r) => r.user_id))) await dispatchFor(deps, userId);
  };
}
