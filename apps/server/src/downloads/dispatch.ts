import { expressionBuilder, sql, type Kysely, type Transaction } from "kysely";
import type { Logger } from "pino";
import type { Database, RenditionsTable } from "../db/schema.ts";
import { ApiError } from "../api/errors.ts";
import type { Principal } from "../auth/guard.ts";
import { lockKey } from "../shared/lockKeys.ts";
import type { DownloadLimits } from "../storage/config.ts";
import { publishCancel, publishDownloadEvent } from "./events.ts";
import { partsOf, versionsOf } from "../library/versions.ts";
import { fetchKey } from "./fetchKey.ts";
import { startOnce } from "./oneAtATime.ts";
import { NO_COOKIES, ownRevision, withoutYes } from "./ownCopy.ts";
import { argsOf, type ProfileArgs, type ProfileRow } from "./profiles.ts";
import type { DownloadQueues, FetchJob } from "./queues.ts";

/** What queueing, dispatching and cancelling need, in the api and in workers alike. */
export interface DownloadContext {
  db: Kysely<Database>;
  queues: DownloadQueues;
  limits: DownloadLimits;
  logger: Logger;
  /**
   * `UROBOROS_PUBLIC_BASE_URL`, the origin Google's WebSub hub calls back on: subscriptions check by
   * push only with one (docs/automation.md#checks).
   */
  publicBaseUrl?: string | null;
  /**
   * Hours after a subscription's download of a new YouTube video at which it is asked again for a
   * better copy (`UROBOROS_AUTO_REFETCH_HOURS`, docs/automation.md); unset or empty: never.
   */
  autoRefetchHours?: readonly number[];
}

const ACTIVE = ["queued", "running"] as const;
const FETCH_ATTEMPTS = 3;
const BACKOFF_MS = 30_000;

export interface QueueInput {
  userId: string;
  requestId: string | null;
  extractor: string;
  videoId: string;
  url: string;
  title: string | null;
  profile: ProfileRow;
  /** The subscription that found it; its library entry carries it (retention's scope). */
  subscriptionId?: string | null;
  /** 0 (the default) dispatches first; 1 waits behind: a subscription's backfill. */
  priority?: 0 | 1;
  /** A subscription check's new video: "New from" goes out once it is in the library. */
  announce?: boolean;
  /**
   * The revision to fetch under, the profile's otherwise: a refetch's own (`versionRevision`), so it
   * always fetches and stores another copy (docs/library.md "Versions").
   */
  revision?: string;
  /** A refetch of this entry: the copy becomes its new version rather than an entry of its own. */
  versionForEntryId?: string;
  /** An automatic refetch's better copy, replacing this rendition for everyone who plays it. */
  upgradeOfRenditionId?: string;
  /** Its owner said yes to their cookies for it (docs/downloads.md "Cookies"): a copy of their own. */
  withCookies?: boolean;
}

export type QueueOutcome = "done" | "queued" | "skipped";

/** Whether `r` is stored under one of these revisions, or as a version of one (docs/library.md "Versions"). */
function storedUnder(revisions: readonly string[]) {
  const eb = expressionBuilder<{ r: RenditionsTable }, "r">();
  return eb.or(
    revisions.map((revision) =>
      eb.and([
        eb.or([
          eb("r.profile_revision", "=", revision),
          eb("r.profile_revision", "like", versionsOf(revision)),
        ]),
        eb("r.profile_revision", "not like", partsOf(revision)),
      ]),
    ),
  );
}

/**
 * The stored copy a download of these revisions takes: the newest of theirs and their versions'
 * (docs/library.md "Versions").
 */
async function storedRendition(
  tx: Transaction<Database>,
  extractor: string,
  videoId: string,
  profileId: string,
  revisions: readonly string[],
): Promise<{ id: string; media_id: string } | undefined> {
  return (
    tx
      .selectFrom("renditions as r")
      .innerJoin("media as m", "m.id", "r.media_id")
      .select(["r.id", "r.media_id"])
      .where("m.extractor", "=", extractor)
      .where("m.video_id", "=", videoId)
      .where("r.profile_id", "=", profileId)
      .where(storedUnder(revisions))
      .orderBy("r.created_at", "desc")
      .orderBy("r.id", "desc")
      // The reaper deletes a rendition under FOR UPDATE: this waits for it, then sees it gone and
      // fetches anew, or holds it until the entry below is committed (docs/automation.md).
      .forKeyShare()
      .executeTakeFirst()
  );
}

/**
 * Whether one of the person's entries plays, or keeps as a version, any copy of this video at these
 * revisions of the profile: the newest stored copy may be another person's refetch, or one they switched
 * away from (docs/library.md "Versions"), so the entry's own copy needn't be it.
 */
async function holdsCopy(
  tx: Transaction<Database>,
  userId: string,
  mediaId: string,
  profileId: string,
  revisions: readonly string[],
): Promise<boolean> {
  const held = await tx
    .selectFrom("library_entries as e")
    .innerJoin("renditions as r", "r.media_id", "e.media_id")
    .select("e.id")
    .where("e.user_id", "=", userId)
    .where("e.media_id", "=", mediaId)
    .where("r.profile_id", "=", profileId)
    .where(storedUnder(revisions))
    .where((eb) =>
      eb.or([
        eb("e.rendition_id", "=", eb.ref("r.id")),
        eb.exists(
          eb
            .selectFrom("entry_versions as v")
            .select("v.entry_id")
            .whereRef("v.entry_id", "=", "e.id")
            .whereRef("v.rendition_id", "=", "r.id"),
        ),
      ]),
    )
    .executeTakeFirst();
  return held !== undefined;
}

/** Something of the request is pending again, so its next finish notifies again. */
async function reopenNotice(db: Kysely<Database>, requestId: string): Promise<void> {
  await db
    .updateTable("download_requests")
    .set({ noticed_at: null })
    .where("id", "=", requestId)
    .where("noticed_at", "is not", null)
    .execute();
}

/** The stored copy as the person's new entry; false when they have the video already. */
async function entryOnStored(
  tx: Transaction<Database>,
  input: QueueInput,
  stored: { id: string; media_id: string },
  revisions: readonly string[],
): Promise<boolean> {
  if (await holdsCopy(tx, input.userId, stored.media_id, input.profile.id, revisions)) return false;
  const entry = await tx
    .insertInto("library_entries")
    .values({
      user_id: input.userId,
      media_id: stored.media_id,
      rendition_id: stored.id,
      subscription_id: input.subscriptionId ?? null,
    })
    .onConflict((oc) => oc.columns(["user_id", "rendition_id"]).doNothing())
    .returning("id")
    .executeTakeFirst();
  return entry !== undefined;
}

/** What `queueDownload` came to; `mediaId` is the stored video's when it is `done` at once. */
export interface Queued {
  outcome: QueueOutcome;
  downloadId: string | null;
  mediaId: string | null;
}

const SKIPPED: Queued = { outcome: "skipped", downloadId: null, mediaId: null };

/**
 * The revision a download goes under, and those whose copies count as having it: the profile's (or
 * a refetch's), and the person's own of it, got with their cookies, which is for them alone.
 */
function revisionsOf(input: QueueInput): { revision: string; revisions: string[] } {
  const plain = input.revision ?? input.profile.revision;
  const own = ownRevision(plain, input.userId);
  return { revision: input.withCookies === true ? own : plain, revisions: [plain, own] };
}

/**
 * Records one download for a person: `skipped` if they already have it or are already getting
 * it, `done` (with a library entry) if the rendition is stored, otherwise `queued` to wait for a
 * dispatch slot. The profile's arguments are snapshotted on the row.
 */
export async function queueDownload(tx: Transaction<Database>, input: QueueInput): Promise<Queued> {
  const extractor = input.extractor.toLowerCase();
  const { revision, revisions } = revisionsOf(input);
  const keyOf = (r: string) => fetchKey(extractor, input.videoId, input.profile.id, r);
  const active = await tx
    .selectFrom("downloads")
    .select("id")
    .where("user_id", "=", input.userId)
    .where("fetch_key", "in", revisions.map(keyOf))
    .where("state", "in", ACTIVE)
    .executeTakeFirst();
  if (active !== undefined) return SKIPPED;
  const stored = await storedRendition(tx, extractor, input.videoId, input.profile.id, revisions);
  if (stored !== undefined && !(await entryOnStored(tx, input, stored, revisions))) {
    return SKIPPED;
  }
  const row = await tx
    .insertInto("downloads")
    .values({
      user_id: input.userId,
      request_id: input.requestId,
      profile_id: input.profile.id,
      profile_revision: revision,
      args: JSON.stringify(argsOf(input.profile)),
      extractor,
      video_id: input.videoId,
      url: input.url,
      title: input.title,
      fetch_key: keyOf(revision),
      cookies_ok_at: input.withCookies === true && stored === undefined ? new Date() : null,
      priority: input.priority ?? 0,
      subscription_id: input.subscriptionId ?? null,
      announce: input.announce ?? false,
      version_for_entry_id: input.versionForEntryId ?? null,
      upgrade_of_rendition_id: input.upgradeOfRenditionId ?? null,
      ...(stored === undefined
        ? {}
        : { state: "done" as const, rendition_id: stored.id, finished_at: new Date() }),
    })
    // Another of theirs for this video, committed since the look above (`downloads_one_active_video`).
    .onConflict((oc) => oc.doNothing())
    .returning("id")
    .executeTakeFirst();
  if (row === undefined) return SKIPPED;
  if (stored !== undefined) {
    return { outcome: "done", downloadId: row.id, mediaId: stored.media_id };
  }
  if (input.requestId !== null) await reopenNotice(tx, input.requestId);
  return { outcome: "queued", downloadId: row.id, mediaId: null };
}

/** A download row's fetch, as a job: everything a worker needs is on the row (the snapshot). */
export interface FetchRow {
  fetch_key: string;
  extractor: string;
  video_id: string;
  url: string;
  profile_id: string;
  profile_revision: string;
  args: unknown;
  profile_name: string;
}

/**
 * Adds the fetch job for `r`, keyed by its fetch key, so a second add while one is live does
 * nothing; on a transaction (`on`), it commits with the caller's rows.
 */
export async function addFetchJob(
  ctx: DownloadContext,
  r: FetchRow,
  on?: Kysely<Database>,
): Promise<void> {
  const job: FetchJob = {
    fetchKey: r.fetch_key,
    extractor: r.extractor,
    videoId: r.video_id,
    url: r.url,
    profileId: r.profile_id,
    profileName: r.profile_name,
    revision: r.profile_revision,
    args: r.args as ProfileArgs,
  };
  await ctx.queues.download.add(
    "fetch",
    job,
    {
      key: r.fetch_key,
      attempts: FETCH_ATTEMPTS,
      backoff: { type: "exponential", delayMs: BACKOFF_MS },
    },
    on,
  );
}

/** Downloads with a person's cookies go one at a time, to ask little of their account. */
const COOKIES_ACTIVE = 1;

/** The person's next downloads to dispatch, those with their cookies or the others, up to `max` at once. */
async function nextOf(
  tx: Transaction<Database>,
  userId: string,
  withCookies: boolean,
  max: number,
) {
  const lane = withCookies ? "is not" : "is";
  const { n } = await tx
    .selectFrom("downloads")
    .select((eb) => eb.fn.countAll<string>().as("n"))
    .where("user_id", "=", userId)
    .where("state", "in", ACTIVE)
    .where("dispatched_at", "is not", null)
    .where("cookies_ok_at", lane, null)
    .executeTakeFirstOrThrow();
  if (Number(n) >= max) return [];
  return (
    tx
      .selectFrom("downloads as d")
      .innerJoin("format_profiles as p", "p.id", "d.profile_id")
      .select([
        "d.id",
        "d.fetch_key",
        "d.extractor",
        "d.video_id",
        "d.url",
        "d.profile_id",
        "d.profile_revision",
        "d.args",
        "p.name as profile_name",
      ])
      .where("d.user_id", "=", userId)
      .where("d.state", "=", "queued")
      .where("d.dispatched_at", "is", null)
      .where("d.cookies_ok_at", lane, null)
      // Held for its owner's OK (docs/downloads.md "Large downloads"): never until they confirm.
      .where("d.size_held_at", "is", null)
      // Held for its broadcast to end (docs/downloads.md "Live links"): its end check releases it.
      .where("d.end_wait_since", "is", null)
      .orderBy("d.priority")
      .orderBy("d.created_at")
      .orderBy("d.id")
      .limit(max - Number(n))
      .execute()
  );
}

/**
 * Dispatches a person's waiting downloads (pasted links and new uploads before backfills, then
 * oldest first) until they have `maxActivePerUser` dispatched, and beside them one with their
 * cookies (docs/downloads.md "Cookies"), which so never waits behind those a rate limit holds; under
 * a per-user transaction lock so concurrent calls never over-dispatch. Each dispatch adds the fetch
 * job inside the transaction, so the two commit together; a second add of a live fetch key does
 * nothing, so a shared fetch is fetched once. Returns how many were dispatched.
 */
export async function dispatchFor(ctx: DownloadContext, userId: string): Promise<number> {
  return ctx.db.transaction().execute(async (tx) => {
    await sql`SELECT pg_advisory_xact_lock(${lockKey("DOWN", userId)})`.execute(tx);
    const rows = [
      ...(await nextOf(tx, userId, false, ctx.limits.maxActivePerUser)),
      ...(await nextOf(tx, userId, true, COOKIES_ACTIVE)),
    ];
    if (rows.length === 0) return 0;
    const ids = rows.map((r) => r.id);
    await tx
      .updateTable("downloads")
      .set({ dispatched_at: new Date() })
      .where("id", "in", ids)
      .execute();
    // In key order, as every dispatch does: two adding the same keys never deadlock.
    const byKey = [...rows].sort((a, b) => (a.fetch_key < b.fetch_key ? -1 : 1));
    for (const r of byKey) await addFetchJob(ctx, r, tx);
    return rows.length;
  });
}

/** A download the principal may act on: their own, or anyone's for an admin; else 404. */
export async function findDownload(db: Kysely<Database>, principal: Principal, id: string) {
  const row = await db
    .selectFrom("downloads")
    .selectAll()
    .where("id", "=", id)
    .$if(principal.role !== "admin", (qb) => qb.where("user_id", "=", principal.userId))
    .executeTakeFirst();
  if (row === undefined) throw new ApiError("not_found", "no such download");
  return row;
}

/** Stops the fetch for `key` when no active download waits on it any more. */
export async function stopFetchIfUnwanted(ctx: DownloadContext, key: string): Promise<void> {
  const waiting = await ctx.db
    .selectFrom("downloads")
    .select("id")
    .where("fetch_key", "=", key)
    .where("state", "in", ACTIVE)
    .executeTakeFirst();
  if (waiting !== undefined) return;
  const job = await ctx.queues.download.get(key);
  if (job === undefined) return;
  if (job.state === "queued" && (await ctx.queues.download.removeQueued(key))) return;
  // It runs, or a worker claimed it since the look: the replica running it aborts.
  await publishCancel(ctx.db, key);
}

export async function cancelDownload(
  ctx: DownloadContext,
  principal: Principal,
  id: string,
): Promise<void> {
  const row = await findDownload(ctx.db, principal, id);
  const updated = await ctx.db
    .updateTable("downloads")
    .set({ state: "cancelled", finished_at: new Date(), ...NO_COOKIES })
    .where("id", "=", id)
    .where("state", "in", ACTIVE)
    .returning("fetch_key")
    .executeTakeFirst();
  if (updated === undefined) throw new ApiError("conflict", "this download is not active");
  // As it is now: a yes to their cookies since `row` was read moved it to a fetch of its own.
  await stopFetchIfUnwanted(ctx, updated.fetch_key);
  await publishDownloadEvent(ctx.db, {
    kind: "state",
    downloadId: id,
    userId: row.user_id,
  });
  await dispatchFor(ctx, row.user_id);
}

/** What starts a download over. */
export const AFRESH = {
  state: "queued",
  dispatched_at: null,
  error_kind: null,
  error_message: null,
  stderr_tail: [] as string[],
  attempts: 0,
  started_at: null,
  finished_at: null,
  retry_at: null,
  // A hold is asked again by the next fetch, unless its owner already said yes.
  size_held_bytes: null,
  size_held_at: null,
  // A broadcast's end is waited for again only if its new recording fails too.
  end_wait_since: null,
} as const;

export async function retryDownload(
  ctx: DownloadContext,
  principal: Principal,
  id: string,
): Promise<void> {
  const row = await findDownload(ctx.db, principal, id);
  const updated = await startOnce(() =>
    ctx.db
      .updateTable("downloads")
      // A yes to their cookies was for the try that ended: this one goes without.
      .set({ ...AFRESH, ...withoutYes(row) })
      .where("id", "=", id)
      .where("state", "in", ["failed", "cancelled"])
      .returning("id")
      .executeTakeFirst(),
  );
  if (updated === undefined) {
    throw new ApiError("conflict", "only a failed or cancelled download can be retried");
  }
  if (row.request_id !== null) await reopenNotice(ctx.db, row.request_id);
  await publishDownloadEvent(ctx.db, {
    kind: "state",
    downloadId: id,
    userId: row.user_id,
  });
  await dispatchFor(ctx, row.user_id);
}

/**
 * Its owner's yes to a download held for its size (docs/downloads.md "Large downloads"): the hold
 * goes and the next fetch for it goes ahead, whatever size yt-dlp says. 409 when it is not held.
 */
export async function confirmDownload(
  ctx: DownloadContext,
  principal: Principal,
  id: string,
): Promise<void> {
  const row = await findDownload(ctx.db, principal, id);
  const updated = await ctx.db
    .updateTable("downloads")
    .set({ size_ok_at: new Date(), size_held_bytes: null, size_held_at: null })
    .where("id", "=", id)
    .where("state", "=", "queued")
    .where("size_held_at", "is not", null)
    .returning("id")
    .executeTakeFirst();
  if (updated === undefined)
    throw new ApiError("conflict", "this download is not waiting for an OK");
  await publishDownloadEvent(ctx.db, { kind: "state", downloadId: id, userId: row.user_id });
  await dispatchFor(ctx, row.user_id);
}
