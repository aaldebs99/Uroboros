import { sql } from "kysely";
import type { DownloadContext } from "../downloads/dispatch.ts";
import type { SmartSearch } from "./service.ts";

/**
 * The leader's part of smart search (docs/smart-search.md "Reading stills"): fetches the model once,
 * then queues every video whose stills this model hasn't read, new ones and the whole library alike.
 */

export const PICTURES_SWEEP_EVERY_MS = 60_000;
/**
 * The most jobs kept waiting, about a minute's work for a GPU: a new video waits behind these, never
 * behind a whole library.
 */
const MOST_WAITING = 60;

/**
 * A video that couldn't be read is tried again after this long: what failed may have been the
 * storage or this machine.
 */
const FAILED_AGAIN_HOURS = 24;

/** One job per video, and one for the model. */
const picturesJobKey = (mediaId: string | null): string => `pictures:${mediaId ?? "model"}`;

/** Gigabytes from a site that may be busy: tried again for hours, then by the next pass. */
const MODEL_ATTEMPTS = { attempts: 8, backoff: { type: "exponential", delayMs: 30_000 } } as const;
const VIDEO_ATTEMPTS = { attempts: 3, backoff: { type: "fixed", delayMs: 60_000 } } as const;

/** The jobs a pass queued, the newest videos first. */
export async function sweepPictures(
  ctx: DownloadContext,
  smart: SmartSearch,
  mostWaiting = MOST_WAITING,
): Promise<number> {
  const state = await smart.state();
  if (state === "no_extension" || state === "off") return 0;
  if (state === "fetching_model") {
    const added = await ctx.queues.pictures.add(
      "pictures",
      { mediaId: null },
      { key: picturesJobKey(null), ...MODEL_ATTEMPTS },
    );
    return added ? 1 : 0;
  }
  const { rows } = await sql<{ id: string }>`
    SELECT s.media_id AS id
    FROM scrub_previews s JOIN media m ON m.id = s.media_id
    WHERE NOT EXISTS (
        SELECT 1 FROM picture_readings r
        WHERE r.media_id = s.media_id AND r.model = ${smart.model.id}
          AND (r.failed_at IS NULL
            OR r.failed_at > now() - make_interval(hours => ${FAILED_AGAIN_HOURS}::integer))
      )
      AND NOT EXISTS (
        SELECT 1 FROM jobs j WHERE j.queue = 'pictures' AND j.key = 'pictures:' || s.media_id
      )
    ORDER BY m.created_at DESC
    LIMIT greatest(0, ${mostWaiting}::integer
      - (SELECT count(*) FROM jobs w WHERE w.queue = 'pictures'))`.execute(ctx.db);
  for (const { id } of rows) {
    await ctx.queues.pictures.add(
      "pictures",
      { mediaId: id },
      { key: picturesJobKey(id), ...VIDEO_ATTEMPTS },
    );
  }
  if (rows.length > 0) ctx.logger.info({ queued: rows.length }, "queued stills for smart search");
  return rows.length;
}
