import type { TaskOutcome } from "@uroboros/contract";
import { noteTaskEvent } from "../health/taskEvents.ts";
import type { WorkerDeps } from "../worker/deps.ts";
import type { Decision } from "./record.ts";
import type { SubscriptionRow } from "./store.ts";

/** How a subscription check's run went, as Admin › Health's Events says it (docs/health.md). */
export interface CheckRun {
  outcome: TaskOutcome;
  summary: string;
  detail?: string;
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** A check that read YouTube's feed and found nothing that needed a listing. */
export const FEED_QUIET: CheckRun = {
  outcome: "nothing",
  summary: "Read YouTube's feed: nothing new",
};

/** A check whose filters changed while it ran: it recorded nothing and runs again at once. */
export const STALE: CheckRun = {
  outcome: "nothing",
  summary: "The filters changed while it ran: checking again under the new ones",
};

/** A full listing: how many it listed, and what became of the videos new to it. */
export function listedRun(listed: number, decisions: readonly Decision[], auto: boolean): CheckRun {
  const count = (o: Decision["outcome"]) => decisions.filter((d) => d.outcome === o).length;
  const queued = count("queue");
  const parts = [
    queued > 0 ? (auto ? `${String(queued)} queued` : plural(queued, "new video")) : null,
    count("waiting") > 0 ? `${String(count("waiting"))} waiting` : null,
    count("filtered") > 0 ? `${String(count("filtered"))} filtered out` : null,
    count("existing") > 0 ? `${String(count("existing"))} there when subscribed` : null,
  ].filter((p): p is string => p !== null);
  const what = `Listed ${plural(listed, "video")}`;
  return parts.length === 0
    ? { outcome: "nothing", summary: `${what}: nothing new` }
    : { outcome: "did_something", summary: `${what}: ${parts.join(", ")}` };
}

/** Notes one check's run for the subscription's owner. */
export function noteCheck(
  deps: WorkerDeps,
  sub: SubscriptionRow,
  startedAt: number,
  run: CheckRun,
): Promise<void> {
  return noteTaskEvent(deps, {
    task: "subscription_check",
    ...run,
    startedAt,
    userId: sub.user_id,
    subject: sub.title ?? sub.url,
    subscriptionId: sub.id,
  });
}
