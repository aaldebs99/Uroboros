import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type ProgressEvent, VideoInfo } from "@uroboros/ytdlp";
import type { FetchJob } from "../downloads/queues.ts";
import { contentTypeOf } from "../storage/contentType.ts";
import { sidecarKey } from "../storage/index.ts";
import type { WorkerDeps } from "./deps.ts";
import { publishAll, waitingUsers } from "./fetchWaiters.ts";
import { filedInfo } from "./filedDetails.ts";
import { upsertMedia } from "./media.ts";

/** What of `info` is worth showing yet: a live broadcast's length so far is not its length. */
function early(info: VideoInfo): VideoInfo {
  const filed = filedInfo(info, null, false);
  return info.liveStatus === "is_live" ? { ...filed, duration: null } : filed;
}

/**
 * Files the details and thumbnail yt-dlp wrote into `dir`, then tells everyone waiting on the
 * fetch. A video that has its thumbnail already is left as it is. The files stay where they are:
 * the finished fetch files them again with the video.
 */
async function fileEarly(deps: WorkerDeps, data: FetchJob, dir: string): Promise<void> {
  const has = await deps.db
    .selectFrom("media")
    .select("thumbnail_key")
    .where("extractor", "=", data.extractor)
    .where("video_id", "=", data.videoId)
    .executeTakeFirst();
  if (has !== undefined && has.thumbnail_key !== null) return;
  const names = await readdir(dir);
  const infoName = names.find((f) => f.endsWith(".info.json"));
  if (infoName === undefined) return;
  const info = early(VideoInfo.parse(JSON.parse(await readFile(join(dir, infoName), "utf8"))));
  const media = { extractor: data.extractor, videoId: data.videoId };
  const mediaId = await upsertMedia(deps.db, media, info);
  const picture = names.find((f) => f.endsWith(".jpg"));
  if (picture !== undefined) {
    const key = sidecarKey(mediaId, "thumbnail", "jpg");
    const { size } = await deps.store.put(key, join(dir, picture), contentTypeOf("jpg"));
    await upsertMedia(deps.db, media, info, { thumbnail: { key, bytes: size } });
  }
  await publishAll(deps, await waitingUsers(deps, data.fetchKey));
}

/**
 * Shows a video's details while it downloads (docs/downloads.md "Live progress"): yt-dlp has
 * written its `.info.json` and thumbnail by the time it reports the video itself downloading
 * (`progress`), when they are filed, once; before that it reports converting the thumbnail. Best effort: a failure is logged, and the finished fetch files them all the same.
 * `settled` waits for the filing, before the folder's files are moved or removed.
 */
export function earlyDetails(deps: WorkerDeps, data: FetchJob, dir: string) {
  let filing: Promise<void> | undefined;
  return {
    progress({ phase }: Pick<ProgressEvent, "phase">): void {
      if (phase !== "downloading" && phase !== "recording") return;
      filing ??= fileEarly(deps, data, dir).catch((err: unknown) => {
        deps.logger.warn({ err, fetchKey: data.fetchKey }, "no details for a video downloading");
      });
    },
    settled: async (): Promise<void> => filing,
  };
}
