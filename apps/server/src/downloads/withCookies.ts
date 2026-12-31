import { cookiesMayHelp, DownloadErrorKind, type UseCookiesBody } from "@uroboros/contract";
import { linkSite } from "@uroboros/contract/cookies";
import type { Kysely, Selectable } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database, DownloadRequestsTable, DownloadsTable } from "../db/schema.ts";
import { savedSites } from "../siteCookies/forJobs.ts";
import { AFRESH, dispatchFor, stopFetchIfUnwanted, type DownloadContext } from "./dispatch.ts";
import { publishDownloadEvent } from "./events.ts";
import { probeJobId } from "./fetchKey.ts";
import { startAlone } from "./oneAtATime.ts";
import { withYes } from "./ownCopy.ts";

/**
 * The person's yes to their own cookies (docs/downloads.md "Cookies"), the only way a run ever has
 * them: for one download of theirs, or one pasted link, that failed without or waits out a rate
 * limit, and only until it ends.
 */

type Failing = Pick<Selectable<DownloadsTable>, "error_kind" | "retry_at">;

/** Whether this is waiting out its site's rate limit, or failed in a way an account might change. */
export function cookiesFit(row: Failing & { state: string }, waits: "queued" | "probing"): boolean {
  const kind = DownloadErrorKind.safeParse(row.error_kind);
  if (!kind.success) return false;
  if (row.state === "failed") return cookiesMayHelp(kind.data);
  return row.state === waits && kind.data === "rate_limited" && row.retry_at !== null;
}

/** Throws unless the person has cookies that open for `url`'s site. */
export async function needCookiesFor(
  db: Kysely<Database>,
  key: Buffer | null,
  userId: string,
  url: string,
): Promise<void> {
  const site = linkSite(url);
  if (site === null || !(await savedSites(db, key, userId)).has(site)) {
    throw new ApiError("conflict", `you have no saved cookies for ${site ?? url}`);
  }
}

const MOVED_ON = "it isn't waiting or failed any more, or an account wouldn't help it";

async function forDownload(
  ctx: DownloadContext,
  key: Buffer | null,
  userId: string,
  id: string,
): Promise<void> {
  const row = await ctx.db
    .selectFrom("downloads")
    .selectAll()
    .where("id", "=", id)
    .where("user_id", "=", userId)
    .executeTakeFirst();
  if (row === undefined) throw new ApiError("not_found", "no such download");
  // An automatic refetch's copy replaces everyone's, which one with a person's cookies never may.
  if (!cookiesFit(row, "queued") || row.upgrade_of_rendition_id !== null) {
    throw new ApiError("conflict", MOVED_ON);
  }
  await needCookiesFor(ctx.db, key, userId, row.url);
  const own = withYes(row, userId);
  const moved = await startAlone(ctx.db, row, () =>
    ctx.db.transaction().execute(async (tx) => {
      const updated = await tx
        .updateTable("downloads")
        .set({ ...AFRESH, ...own })
        .where("id", "=", id)
        .where("state", "=", row.state)
        .where("fetch_key", "=", row.fetch_key)
        .returning("id")
        .executeTakeFirst();
      if (updated === undefined) return false;
      // A job of its own, put off till a cooldown ends (a replica of the release before does that),
      // makes way for the one that runs now: before the commit, as any dispatch after it may add that.
      await ctx.queues.download.removeQueued(own.fetch_key, tx);
      return true;
    }),
  );
  if (!moved) throw new ApiError("conflict", MOVED_ON);
  // The shared fetch it waited on goes when nobody else does.
  await stopFetchIfUnwanted(ctx, row.fetch_key);
  if (row.request_id !== null) {
    await ctx.db
      .updateTable("download_requests")
      .set({ noticed_at: null })
      .where("id", "=", row.request_id)
      .execute();
  }
  await publishDownloadEvent(ctx.db, { kind: "state", downloadId: id, userId });
  await dispatchFor(ctx, userId);
}

type RequestRow = Selectable<DownloadRequestsTable>;

async function forRequest(
  ctx: DownloadContext,
  key: Buffer | null,
  userId: string,
  id: string,
): Promise<void> {
  const row: RequestRow | undefined = await ctx.db
    .selectFrom("download_requests")
    .selectAll()
    .where("id", "=", id)
    .where("user_id", "=", userId)
    .executeTakeFirst();
  if (row === undefined) throw new ApiError("not_found", "no such request");
  if (row.intent !== "download" || !cookiesFit(row, "probing")) {
    throw new ApiError("conflict", MOVED_ON);
  }
  await needCookiesFor(ctx.db, key, userId, row.url);
  const moved = await ctx.db.transaction().execute(async (tx) => {
    const updated = await tx
      .updateTable("download_requests")
      .set({
        state: "probing",
        error_kind: null,
        error_message: null,
        stderr_tail: [],
        retry_at: null,
        cookies_ok_at: new Date(),
        cookies_offered_at: null,
      })
      .where("id", "=", id)
      .where("state", "=", row.state)
      .returning("id")
      .executeTakeFirst();
    if (updated === undefined) return false;
    // One waiting out a cooldown is put off till it ends: this one runs now.
    await ctx.queues.probe.removeQueued(probeJobId(id), tx);
    const added = await ctx.queues.probe.add(
      "probe",
      { requestId: id },
      { key: probeJobId(id) },
      tx,
    );
    // The job of its last look, still ending: nothing would look at it again after that.
    if (!added)
      throw new ApiError("conflict", "it is still being looked at: try again in a moment");
    return true;
  });
  if (!moved) throw new ApiError("conflict", MOVED_ON);
}

/** The person's yes, for one of theirs; 404 for anyone else's, 409 when it no longer needs one. */
export async function useCookies(
  ctx: DownloadContext,
  key: Buffer | null,
  userId: string,
  { kind, id }: UseCookiesBody,
): Promise<void> {
  await (kind === "download" ? forDownload : forRequest)(ctx, key, userId, id);
  // Their other pages take the toast that asked down.
  await publishDownloadEvent(ctx.db, { kind: "requests", userId });
}
