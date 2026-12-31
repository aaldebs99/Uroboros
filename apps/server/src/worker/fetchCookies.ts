import type { SignIn, YtDlpError } from "@uroboros/ytdlp";
import type { Updateable } from "kysely";
import type { DownloadsTable } from "../db/schema.ts";
import { dispatchFor } from "../downloads/dispatch.ts";
import type { FetchJob } from "../downloads/queues.ts";
import { isOwnRevision, NO_COOKIES, withoutYes } from "../downloads/ownCopy.ts";
import { activeCooldown, siteOf } from "../downloads/rateLimits.ts";
import { takeCookies } from "../siteCookies/forJobs.ts";
import { loginsForFetch } from "../siteLogins/forJobs.ts";
import type { WorkerDeps } from "./deps.ts";
import { ACTIVE, publishAll } from "./fetchWaiters.ts";
import { noticeSettled } from "./settledNotices.ts";

/**
 * A fetch with its person's own cookies (docs/downloads.md "Cookies"). Only a download they said
 * yes to for this very try has them, and it is alone on its fetch (`ownRevision`), so what it gets
 * is theirs and a shared fetch never sees anybody's.
 */

/**
 * The cookies this fetch runs with, which its person said yes to; null for every other fetch, and
 * for one whose yes is over or whose cookies were removed since (`backToShared`).
 */
export async function cookiesForFetch(
  deps: Pick<WorkerDeps, "db" | "ytdlp">,
  data: Pick<FetchJob, "fetchKey" | "revision" | "url">,
): Promise<string | null> {
  if (!isOwnRevision(data.revision)) return null;
  const row = await deps.db
    .selectFrom("downloads")
    .select("user_id")
    .where("fetch_key", "=", data.fetchKey)
    .where("state", "in", ACTIVE)
    .where("cookies_ok_at", "is not", null)
    .executeTakeFirst();
  if (row === undefined || !isOwnRevision(data.revision, row.user_id)) return null;
  return takeCookies(deps.db, deps.ytdlp.secretsKey, row.user_id, data.url);
}

/** How a fetch signs in: with those cookies alone, or per site the earliest waiter's saved login. */
export async function signInOf(
  deps: WorkerDeps,
  data: FetchJob,
  cookies: string | null,
): Promise<SignIn> {
  if (cookies !== null) return { cookies };
  return {
    logins: await loginsForFetch(deps.db, deps.ytdlp.secretsKey, data.fetchKey, deps.logger),
  };
}

/** The one download waiting on a fetch of a person's own. */
const onlyWaiter = (deps: Pick<WorkerDeps, "db">, fetchKey: string) =>
  deps.db
    .selectFrom("downloads")
    .selectAll()
    .where("fetch_key", "=", fetchKey)
    .where("state", "in", ACTIVE)
    .executeTakeFirst();

/**
 * Puts the download on the fetch everyone's go to, without cookies, with `values` besides; it fails
 * with them instead (false) when its person asked for the video again meanwhile, which waits there.
 */
async function share(
  deps: WorkerDeps,
  row: NonNullable<Awaited<ReturnType<typeof onlyWaiter>>>,
  values: Updateable<DownloadsTable>,
): Promise<boolean> {
  const set = (v: Updateable<DownloadsTable>) =>
    deps.db
      .updateTable("downloads")
      .set({ ...values, ...v })
      .where("id", "=", row.id)
      .where("state", "in", ACTIVE)
      .execute();
  try {
    await set({ state: "queued", dispatched_at: null, started_at: null, ...withoutYes(row) });
    return true;
  } catch (err) {
    if ((err as { code?: string }).code !== "23505") throw err;
    await set({ state: "failed", finished_at: new Date(), ...NO_COOKIES });
    await noticeSettled(deps, [row.id]);
    return false;
  }
}

/**
 * A fetch of a person's own that has no cookies to run with (they removed them, or a replica of the
 * release before queued it again): its download goes back to the fetch everyone's go to.
 */
export async function backToShared(deps: WorkerDeps, data: FetchJob): Promise<void> {
  const row = await onlyWaiter(deps, data.fetchKey);
  if (row === undefined) return;
  await share(deps, row, {});
  deps.logger.info({ downloadId: row.id }, "no cookies for a download that was to have them");
  await publishAll(deps, [row]);
  await dispatchFor(deps, row.user_id);
}

/**
 * The site limits the person's account as well: that is the end of their yes, and nothing here is
 * the server's limit to note. While the site limits the server too, the download goes back to
 * waiting that out, without cookies, as it was; otherwise it fails.
 */
export async function accountLimited(
  deps: WorkerDeps,
  data: FetchJob,
  err: YtDlpError,
): Promise<void> {
  const row = await onlyWaiter(deps, data.fetchKey);
  if (row === undefined) return;
  const until = await activeCooldown(deps.db, siteOf(data.url), "site");
  const limited = {
    error_kind: "rate_limited",
    error_message: "the site is limiting your account too",
    stderr_tail: err.stderrTail,
  };
  if (until !== null) await share(deps, row, { ...limited, retry_at: until });
  else {
    await deps.db
      .updateTable("downloads")
      .set({ ...limited, state: "failed", finished_at: new Date(), ...NO_COOKIES })
      .where("id", "=", row.id)
      .where("state", "in", ACTIVE)
      .execute();
    await noticeSettled(deps, [row.id]);
  }
  deps.logger.info({ downloadId: row.id, until }, "the site rate-limited a person's own account");
  await publishAll(deps, [row]);
  await dispatchFor(deps, row.user_id);
}
