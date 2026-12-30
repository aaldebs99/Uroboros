import { sql } from "kysely";
import type { DownloadContext } from "../downloads/dispatch.ts";
import { failureText, noteTaskEvent } from "../health/taskEvents.ts";
import { quietSkipsJobKey } from "../library/skipRefetch.ts";

export const RECHECK_EVERY_MS = 60 * 60 * 1000;
/** Quiet refreshes queued per pass, at most: the rest wait for the next. */
export const RECHECK_BATCH = 50;
/** How long a video counts as new: its file made, and the video uploaded, this many days ago. */
const NEW_FOR_DAYS = 7;
/** How often a new video is asked about, at most, counting a refresh its page asked for. */
const ONCE_IN_HOURS = 24;

/**
 * The leader's re-check of new videos (docs/automation.md#sponsorblock): SponsorBlock's users label
 * and mark a video most in its first days, just when a subscription fetches it, so each YouTube
 * file made in the last week, of a video uploaded in the last week (or on a day nobody knows), is
 * asked about again once a day. A pass claims each file's turn (`skips_refreshed_at`, the claim
 * a page's quiet refresh makes too, so a video someone just opened waits for its next day) and
 * queues a quiet `skips` job as the file's first owner, which puts what it finds on the file for
 * everyone. Each pass is logged in Admin › Health's Events. Answers how many it queued.
 */
export async function recheckYoungVideos(
  ctx: DownloadContext,
  batch = RECHECK_BATCH,
): Promise<number> {
  const startedAt = Date.now();
  try {
    const queued = await queueRechecks(ctx, batch);
    await noteTaskEvent(ctx, {
      task: "sponsorblock_recheck",
      outcome: queued > 0 ? "did_something" : "nothing",
      summary:
        queued > 0
          ? `Asking SponsorBlock again about ${String(queued)} new ${queued === 1 ? "video" : "videos"}`
          : "No new video due to be asked about again",
      startedAt,
    });
    return queued;
  } catch (err) {
    await noteTaskEvent(ctx, {
      task: "sponsorblock_recheck",
      outcome: "failed",
      summary: "The re-check failed",
      detail: failureText(err),
      startedAt,
    });
    throw err;
  }
}

/** One pass's claims and queued jobs; how many it queued. */
async function queueRechecks(ctx: DownloadContext, batch: number): Promise<number> {
  // A file's turn is due when it was never asked about, or not in the last day.
  const lately = sql<Date>`now() - make_interval(hours => ${ONCE_IN_HOURS})`;
  return ctx.db.transaction().execute(async (tx) => {
    const due = tx
      .selectFrom("renditions as r")
      .innerJoin("media as m", "m.id", "r.media_id")
      .select("r.id")
      .where("m.extractor", "=", "youtube")
      .where("r.orphaned_at", "is", null)
      .where("r.created_at", ">", sql<Date>`now() - make_interval(days => ${NEW_FOR_DAYS})`)
      .where((eb) =>
        eb.or([
          eb("m.upload_date", "is", null),
          eb(
            "m.upload_date",
            ">=",
            sql<string>`to_char(current_date - ${NEW_FOR_DAYS}::int, 'YYYYMMDD')`,
          ),
        ]),
      )
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom("library_entries as e")
            .select("e.id")
            .whereRef("e.rendition_id", "=", "r.id"),
        ),
      )
      .where((eb) =>
        eb.or([eb("r.skips_refreshed_at", "is", null), eb("r.skips_refreshed_at", "<", lately)]),
      )
      .orderBy("r.created_at", "desc")
      .limit(batch);
    // The claim checks the turn again, so a page claiming it meanwhile keeps it.
    const claimed = await tx
      .updateTable("renditions")
      .set({ skips_refreshed_at: sql<Date>`now()` })
      .where("id", "in", due)
      .where((eb) =>
        eb.or([eb("skips_refreshed_at", "is", null), eb("skips_refreshed_at", "<", lately)]),
      )
      .returning("id")
      .execute();
    if (claimed.length === 0) return 0;
    const owners = await tx
      .selectFrom("library_entries")
      .select(["id", "user_id", "rendition_id"])
      .where(
        "rendition_id",
        "in",
        claimed.map((c) => c.id),
      )
      .distinctOn("rendition_id")
      .orderBy("rendition_id")
      .orderBy("added_at")
      .orderBy("id")
      .execute();
    for (const o of owners) {
      await ctx.queues.probe.add(
        "skips",
        { entryId: o.id, userId: o.user_id, quiet: true, recheck: true },
        { key: quietSkipsJobKey(o.id), attempts: 1 },
        tx,
      );
    }
    if (owners.length > 0) {
      ctx.logger.info({ queued: owners.length }, "re-checking new videos with SponsorBlock");
    }
    return owners.length;
  });
}
