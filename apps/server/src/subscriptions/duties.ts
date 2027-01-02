import type { DownloadContext } from "../downloads/dispatch.ts";
import { CAPTION_INDEX_EVERY_MS, indexPendingCaptions } from "../library/captionIndex.ts";
import { periodicDuty } from "../shared/periodic.ts";
import { measureFileSizes, MEASURE_EVERY_MS } from "../storage/measure.ts";
import { reapOnce, REAPER_EVERY_MS } from "../storage/reaper.ts";
import type { MediaStore } from "../storage/store.ts";
import { reconcileSessions, SESSION_DUTY_EVERY_MS } from "../transcode/sessionDuties.ts";
import { sweepUploads, UPLOAD_SWEEP_EVERY_MS } from "../uploads/sweep.ts";
import { EXPORT_SWEEP_EVERY_MS, sweepExports } from "../exports/sweep.ts";
import { PREVIEW_SWEEP_EVERY_MS, sweepPreviews } from "../previews/sweep.ts";
import { RECHECK_EVERY_MS, recheckYoungVideos } from "../sponsorblock/recheck.ts";
import { reconcileStreams, STREAM_DUTY_EVERY_MS } from "../streams/duties.ts";
import { checkDueChannels, LIVE_DUE_EVERY_MS } from "../streamChannels/due.ts";
import { checkDueSubscriptions, DUE_EVERY_MS } from "./due.ts";
import { RETENTION_EVERY_MS, retentionPass } from "./retention.ts";
import { WEBSUB_EVERY_MS, websubReconciler } from "../websub/duty.ts";
import type { SmartSearch } from "../smartSearch/service.ts";
import { PICTURES_SWEEP_EVERY_MS, sweepPictures } from "../smartSearch/sweep.ts";

/**
 * The leader's automation duties: queue due checks (subscriptions' and saved stream channels' live
 * checks) every few seconds, keep Google's WebSub hub subscribed to the channels checked by push
 * every minute, apply retention hourly, run the reaper
 * every 15 minutes, measure stored files without a size every minute (docs/library.md "Stats"),
 * and look after playback sessions (lost runs, abandoned and ended sessions), streams (lost pulls
 * and probes, unwatched and ended streams),
 * uploads (lost jobs, abandoned and old uploads), copies to save (lost jobs), captions still to read
 * for search every minute, new videos to ask SponsorBlock about again every hour and, unless they
 * are off, the hover previews still to make every minute; and with smart search on, the stills still
 * to read.
 */
export function automationDuties(
  ctx: DownloadContext,
  store: MediaStore,
  opts: { generatePreviews: boolean; smartSearch?: SmartSearch | null },
) {
  const due = periodicDuty(
    "due checks",
    DUE_EVERY_MS,
    () => checkDueSubscriptions(ctx),
    ctx.logger,
  );
  const websub = periodicDuty("websub", WEBSUB_EVERY_MS, websubReconciler(ctx), ctx.logger);
  const live = periodicDuty(
    "live checks",
    LIVE_DUE_EVERY_MS,
    () => checkDueChannels(ctx),
    ctx.logger,
  );
  const retention = periodicDuty(
    "retention",
    RETENTION_EVERY_MS,
    async () => {
      const removed = await retentionPass(ctx);
      if (removed > 0) ctx.logger.info({ removed }, "retention removed library entries");
    },
    ctx.logger,
  );
  const reaper = periodicDuty(
    "reaper",
    REAPER_EVERY_MS,
    () => reapOnce(ctx.db, store, ctx.logger),
    ctx.logger,
  );
  const sizes = periodicDuty(
    "file sizes",
    MEASURE_EVERY_MS,
    async () => {
      const measured = await measureFileSizes(ctx.db, store);
      if (measured > 0) ctx.logger.info({ measured }, "measured stored files' sizes");
    },
    ctx.logger,
  );
  const sessions = periodicDuty(
    "playback sessions",
    SESSION_DUTY_EVERY_MS,
    () => reconcileSessions(ctx),
    ctx.logger,
  );
  const streams = periodicDuty(
    "streams",
    STREAM_DUTY_EVERY_MS,
    () => reconcileStreams(ctx, store),
    ctx.logger,
  );
  const uploads = periodicDuty(
    "uploads",
    UPLOAD_SWEEP_EVERY_MS,
    () => sweepUploads(ctx, store),
    ctx.logger,
  );
  const exports = periodicDuty(
    "copies to save",
    EXPORT_SWEEP_EVERY_MS,
    () => sweepExports(ctx),
    ctx.logger,
  );
  const captions = periodicDuty(
    "captions for search",
    CAPTION_INDEX_EVERY_MS,
    async () => {
      const read = await indexPendingCaptions(ctx, store);
      if (read > 0) ctx.logger.info({ read }, "read waiting captions for search");
    },
    ctx.logger,
  );
  const sponsorBlock = periodicDuty(
    "SponsorBlock re-check",
    RECHECK_EVERY_MS,
    async () => {
      await recheckYoungVideos(ctx);
    },
    ctx.logger,
  );
  const previews = periodicDuty(
    "hover previews",
    PREVIEW_SWEEP_EVERY_MS,
    async () => {
      await sweepPreviews(ctx);
    },
    ctx.logger,
  );
  const { smartSearch } = opts;
  const pictures =
    smartSearch == null
      ? null
      : periodicDuty(
          "stills for smart search",
          PICTURES_SWEEP_EVERY_MS,
          () => sweepPictures(ctx, smartSearch),
          ctx.logger,
        );
  return async (signal: AbortSignal): Promise<void> => {
    await Promise.all([
      due(signal),
      websub(signal),
      live(signal),
      retention(signal),
      reaper(signal),
      sizes(signal),
      sessions(signal),
      streams(signal),
      uploads(signal),
      exports(signal),
      captions(signal),
      sponsorBlock(signal),
      ...(opts.generatePreviews ? [previews(signal)] : []),
      ...(pictures === null ? [] : [pictures(signal)]),
    ]);
  };
}
