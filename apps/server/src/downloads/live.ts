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

/**
 * Whether the person's download of a live broadcast is under way, found by their requests for its
 * link (Download VOD pastes the stream's): `downloading` while one is looked at or its download is
 * queued or recording, `waiting` while one waits for the broadcast to end (or its download, held
 * for it); null when none is, so it can be asked for again.
 */
export async function vodUnderWay(
  db: Kysely<Database>,
  userId: string,
  url: string,
): Promise<"downloading" | "waiting" | null> {
  const rows = await db
    .selectFrom("download_requests as r")
    .leftJoin("downloads as d", (j) =>
      j.onRef("d.request_id", "=", "r.id").on("d.state", "in", ["queued", "running"]),
    )
    .select(["r.state", "d.id as download", "d.end_wait_since"])
    .where("r.user_id", "=", userId)
    .where("r.url", "=", url)
    .where("r.intent", "=", "download")
    .execute();
  const downloading = rows.some(
    (r) => r.state === "probing" || (r.download !== null && r.end_wait_since === null),
  );
  if (downloading) return "downloading";
  const waiting = rows.some((r) => r.state === "waiting" || r.end_wait_since !== null);
  return waiting ? "waiting" : null;
}
