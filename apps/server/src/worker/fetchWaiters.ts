import { publishDownloadEvents } from "../downloads/events.ts";
import type { WorkerDeps } from "./deps.ts";

/** Who waits on a fetch, and telling their open pages (`fetch.ts`, `earlyDetails.ts`). */

export const ACTIVE = ["queued", "running"] as const;

export interface Waiter {
  id: string;
  user_id: string;
}

export async function waitingUsers(deps: Pick<WorkerDeps, "db">, key: string): Promise<Waiter[]> {
  return deps.db
    .selectFrom("downloads")
    .select(["id", "user_id"])
    .where("fetch_key", "=", key)
    .where("state", "in", ACTIVE)
    .execute();
}

export async function publishAll(
  deps: Pick<WorkerDeps, "db">,
  rows: readonly Waiter[],
): Promise<void> {
  await publishDownloadEvents(
    deps.db,
    rows.map((r) => ({ kind: "state", downloadId: r.id, userId: r.user_id })),
  );
}
