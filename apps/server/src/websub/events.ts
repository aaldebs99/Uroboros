import type { Kysely } from "kysely";
import type { Logger } from "pino";
import type { Database } from "../db/schema.ts";
import { noteTaskEvent, type TaskRun } from "../health/taskEvents.ts";

/**
 * WebSub's runs in Admin › Health's Events (docs/health.md "Events"): each ask of YouTube's hub
 * and each answer it calls back with, for the channel's subscriptions.
 */

/**
 * Whose a channel's push is: the one subscription that wants it, or several people's. Once none
 * wants it (push turned off, or paused: why it is stopped), those that follow the channel.
 */
async function whose(db: Kysely<Database>, channelId: string) {
  const all = await db
    .selectFrom("subscriptions")
    .select(["id", "user_id", "title", "url", "push", "enabled"])
    .where("source_id", "=", channelId)
    .orderBy("created_at")
    .execute();
  const wanting = all.filter((s) => s.push && s.enabled);
  const subs = wanting.length > 0 ? wanting : all;
  const [first] = subs;
  if (first === undefined) return { subject: channelId };
  const name = first.title ?? first.url;
  if (subs.length > 1) {
    return { subject: `${name} (${String(subs.length)} subscriptions)` };
  }
  return { userId: first.user_id, subscriptionId: first.id, subject: name };
}

/** Notes one ask or answer for `channelId`'s push. */
export async function noteWebsub(
  deps: { db: Kysely<Database>; logger: Logger },
  channelId: string,
  run: Pick<TaskRun, "outcome" | "summary" | "detail" | "startedAt">,
): Promise<void> {
  try {
    await noteTaskEvent(deps, { task: "websub", ...run, ...(await whose(deps.db, channelId)) });
  } catch (err) {
    deps.logger.warn({ err, channelId }, "could not log a WebSub run");
  }
}
