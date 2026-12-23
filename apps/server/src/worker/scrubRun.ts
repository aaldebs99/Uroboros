import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { ffprobe, scrubSheetFile, scrubSheetsArgs, scrubStillsArgs } from "@uroboros/ytdlp";
import { sql } from "kysely";
import { UnrecoverableError } from "../jobs/errors.ts";
import {
  GRID,
  scrubEvery,
  scrubSheetKey,
  scrubSheets,
  stillSize,
  type ScrubIndex,
} from "../previews/scrub.ts";
import type { WorkerDeps } from "./deps.ts";
import { env, runFfmpeg } from "./ffmpegRun.ts";

/**
 * A media's scrub previews (docs/library.md "Scrub previews"), made by the `preview` job from its
 * hover preview: stills of it, one every few seconds, tiled into grids stored beside it, and a row
 * in `scrub_previews` that says how to index them.
 */

const STILL = /^still-\d+\.jpg$/;

/** A size the probe didn't give: the hover preview's own, 480p. */
const FALLBACK = { width: 854, height: 480 };

/**
 * Makes and stores a media's scrub previews from its hover preview at `input` (the clip the job
 * just made, or the stored one: a path or a presigned URL), in a folder of `dir`.
 */
export async function makeScrub(
  deps: WorkerDeps,
  mediaId: string,
  input: string,
  dir: string,
  signal: AbortSignal,
): Promise<void> {
  const t = deps.transcoder;
  const info = await ffprobe(input, { binary: t.ffprobe.binary, ...env(t.ffprobe.env), signal });
  const video = info.streams.find((s) => s.type === "video" && !s.attachedPic);
  if (video === undefined) throw new UnrecoverableError("the hover preview has no picture");
  const every = scrubEvery(info.duration ?? Number.NaN);
  const size = stillSize(video.width ?? FALLBACK.width, video.height ?? FALLBACK.height);
  const out = join(dir, "scrub");
  await mkdir(out, { recursive: true });
  const plan = { input, dir: out, every, ...size, grid: GRID };
  await runFfmpeg(deps, scrubStillsArgs(plan), signal);
  // Counted, so the index never points past the last still (the last grid is padded).
  const frames = (await readdir(out)).filter((name) => STILL.test(name)).length;
  if (frames === 0) throw new UnrecoverableError("the hover preview gave no stills");
  await runFfmpeg(deps, scrubSheetsArgs(plan), signal);
  await storeScrub(deps, mediaId, out, { every, frames, ...size });
}

/**
 * Stores the grids and records them. A media gone meanwhile takes them back; one that goes after
 * leaves a row the reaper finds without its media, and trashes.
 */
async function storeScrub(
  deps: WorkerDeps,
  mediaId: string,
  dir: string,
  index: ScrubIndex,
): Promise<void> {
  const sheets = scrubSheets(index.frames);
  let bytes = 0;
  for (let n = 0; n < sheets; n++) {
    const { size } = await deps.store.put(
      scrubSheetKey(mediaId, n),
      scrubSheetFile(dir, n),
      "image/jpeg",
    );
    bytes += size;
  }
  const media = await deps.db
    .selectFrom("media")
    .select("id")
    .where("id", "=", mediaId)
    .executeTakeFirst();
  if (media === undefined) {
    for (let n = 0; n < sheets; n++) await deps.store.delete(scrubSheetKey(mediaId, n));
    return;
  }
  await deps.db
    .insertInto("scrub_previews")
    .values({
      media_id: mediaId,
      every_seconds: index.every,
      frames: index.frames,
      width: index.width,
      height: index.height,
      sheets,
      bytes,
    })
    .onConflict((oc) => oc.column("media_id").doNothing())
    .execute();
}

/**
 * Marks a media whose hover preview stands but whose scrub previews failed for good, so the
 * backfill leaves it be.
 */
export async function failScrub(deps: WorkerDeps, mediaId: string, err: unknown): Promise<void> {
  await deps.db
    .updateTable("media")
    .set({ scrub_failed_at: sql<Date>`now()` })
    .where("id", "=", mediaId)
    .where("preview_key", "is not", null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("scrub_previews as s")
            .select("s.media_id")
            .where("s.media_id", "=", mediaId),
        ),
      ),
    )
    .execute();
  deps.logger.warn({ err, mediaId }, "a video's scrub previews could not be made");
}
