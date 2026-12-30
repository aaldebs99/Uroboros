import type { SignIn, YtDlpError } from "@uroboros/ytdlp";
import { dispatchFor } from "../downloads/dispatch.ts";
import type { FetchJob } from "../downloads/queues.ts";
import { isOwnRevision, withoutYes } from "../downloads/ownCopy.ts";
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
 * for one whose cookies were removed since, which then runs without.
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
  const row = await deps.db
    .selectFrom("downloads")
    .selectAll()
    .where("fetch_key", "=", data.fetchKey)
    .where("state", "in", ACTIVE)
    .executeTakeFirst();
  if (row === undefined) return;
  const until = await activeCooldown(deps.db, siteOf(data.url), "site");
  const limited = {
    error_kind: "rate_limited",
    error_message: "the site is limiting your account too",
    stderr_tail: err.stderrTail,
  };
  const set = (values: object) =>
    deps.db
      .updateTable("downloads")
      .set({ ...limited, ...values })
      .where("id", "=", row.id)
      .where("state", "in", ACTIVE)
      .execute();
  const fail = async () => {
    await set({ state: "failed", finished_at: new Date() });
    await noticeSettled(deps, [row.id]);
  };
  if (until === null) await fail();
  else {
    const waits = { state: "queued", dispatched_at: null, started_at: null, retry_at: until };
    await set({ ...waits, ...withoutYes(row) }).catch(async (error: unknown) => {
      // Asked for again meanwhile, without cookies: that one waits already.
      if ((error as { code?: string }).code !== "23505") throw error;
      await fail();
    });
  }
  deps.logger.info({ downloadId: row.id, until }, "the site rate-limited a person's own account");
  await publishAll(deps, [row]);
  await dispatchFor(deps, row.user_id);
}
