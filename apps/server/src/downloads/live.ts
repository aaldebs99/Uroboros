import type { DownloadRequest } from "@uroboros/contract";
import type { Kysely } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Principal } from "../api/principal.ts";
import type { Database } from "../db/schema.ts";
import { findDownload, type DownloadContext } from "./dispatch.ts";
import { latestProgress, publishStop } from "./events.ts";
import { toRequest } from "./requests.ts";

/**
 * Live links (docs/downloads.md "Live links"): a running recording stopped early, keeping what it
 * has, and the person's links waiting for their broadcasts to end.
 */

/**
 * Stops a live broadcast's recording, which then files what it has as if the broadcast had ended:
 * for everyone waiting on its fetch. Only a download recording now (its progress says so).
 */
export async function stopRecording(
  ctx: DownloadContext,
  principal: Principal,
  id: string,
): Promise<void> {
  const row = await findDownload(ctx.db, principal, id);
  const progress = (await latestProgress(ctx.db, [row.fetch_key])).get(row.fetch_key);
  if (row.state !== "running" || progress?.phase !== "recording") {
    throw new ApiError("conflict", "this download is not recording a live broadcast");
  }
  await publishStop(ctx.db, row.fetch_key);
}

/** The person's live links waiting for their broadcasts to end, newest first. */
export async function listWaiting(
  db: Kysely<Database>,
  userId: string,
): Promise<DownloadRequest[]> {
  const rows = await db
    .selectFrom("download_requests")
    .selectAll()
    .where("user_id", "=", userId)
    .where("state", "=", "waiting")
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .execute();
  return rows.map(toRequest);
}
