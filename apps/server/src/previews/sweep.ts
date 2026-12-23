import { sql, type ExpressionBuilder } from "kysely";
import type { Database } from "../db/schema.ts";
import type { DownloadContext } from "../downloads/dispatch.ts";
import { queuePreview } from "./queue.ts";
import { hasStoredVideo, previewsStalled } from "./stall.ts";

export const PREVIEW_SWEEP_EVERY_MS = 60_000;
/** Previews queued per pass: a library works through at the encoder's pace, never flooding `jobs`. */
export const PREVIEW_SWEEP_BATCH = 30;

/** Whether the last pass found previews stalled, so it says so once rather than every minute. */
let saidStalled = false;

type MediaRef = ExpressionBuilder<Database & { m: Database["media"] }, "m">;

/** No job of the `preview` queue for media `m` (its key is `preview:<id>`). */
const notQueued = (eb: MediaRef) =>
  eb.not(
    eb.exists(
      eb
        .selectFrom("jobs as j")
        .select("j.id")
        .where("j.queue", "=", "preview")
        .where("j.key", "=", sql<string>`'preview:' || m.id`),
    ),
  );

/** No scrub previews made for media `m`. */
const notScrubbed = (eb: MediaRef) =>
  eb.not(
    eb.exists(
      eb.selectFrom("scrub_previews as s").select("s.media_id").whereRef("s.media_id", "=", "m.id"),
    ),
  );

/**
 * The leader's backfill of hover previews (docs/library.md "Hover previews"): queues the media
 * with a stored video and no preview, none failed for good, and none already queued; then, in what
 * is left of the pass, those with a preview but no scrub previews (none failed for good, and still
 * a stored video someone has), whose job makes only those. While previews are stalled (no replica makes them) it queues none, and
 * warns once how to fix it.
 */
export async function sweepPreviews(ctx: DownloadContext): Promise<number> {
  if (await previewsStalled(ctx.db)) {
    if (!saidStalled) {
      ctx.logger.warn(
        "hover previews are waiting and no replica is making them: set UROBOROS_TRANSCODE_CONCURRENCY above 0 on a replica, or UROBOROS_GENERATE_PREVIEWS=false",
      );
    }
    saidStalled = true;
    return 0;
  }
  saidStalled = false;
  const due = await ctx.db
    .selectFrom("media as m")
    .select("m.id")
    .where("m.preview_key", "is", null)
    .where("m.preview_failed_at", "is", null)
    .where(hasStoredVideo)
    .where(notQueued)
    .orderBy("m.created_at", "desc")
    .limit(PREVIEW_SWEEP_BATCH)
    .execute();
  const left = PREVIEW_SWEEP_BATCH - due.length;
  const scrub =
    left === 0
      ? []
      : await ctx.db
          .selectFrom("media as m")
          .select("m.id")
          .where("m.preview_key", "is not", null)
          .where("m.scrub_failed_at", "is", null)
          // Nobody's any more: the reaper takes the hover preview, and nothing is lost by
          // waiting, since a video added again is unmarked and found then.
          .where(hasStoredVideo)
          .where(notScrubbed)
          .where(notQueued)
          .orderBy("m.created_at", "desc")
          .limit(left)
          .execute();
  // In one transaction, so the nudges to each person fold into one (Postgres drops a repeated
  // payload within a transaction) rather than one per video.
  await ctx.db.transaction().execute(async (tx) => {
    for (const { id } of [...due, ...scrub]) await queuePreview(ctx, id, tx);
  });
  if (due.length > 0) ctx.logger.info({ queued: due.length }, "queued hover previews");
  if (scrub.length > 0) ctx.logger.info({ queued: scrub.length }, "queued scrub previews");
  return due.length + scrub.length;
}
