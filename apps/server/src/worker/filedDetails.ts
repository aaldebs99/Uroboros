import { access, mkdir, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import {
  fetchInfoFile,
  frameAt,
  grabFrame,
  YtDlpError,
  type Chapter,
  type DownloadedFile,
  type MediaInfo,
  type SiteLoginSecret,
  type VideoInfo,
} from "@uroboros/ytdlp";
import { broadcastTitle } from "../streams/liveTitle.ts";
import type { WorkerDeps } from "./deps.ts";
import { ShutdownAbort } from "./fetchStops.ts";
import { INFO_TIMEOUT_MS } from "./subtitleStep.ts";

/**
 * What a stored video's media row is filed from (docs/downloads.md "Live links", docs/library.md):
 * yt-dlp's details of it, the `.info.json` they came in and the thumbnail beside them, if any.
 * A download's are those its run wrote; a live recording's are asked for again once it is over,
 * as its run wrote them when the recording began.
 */
export interface FiledDetails {
  info: VideoInfo;
  infoJsonPath: string;
  thumbnailPath: string | null;
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

/** The details a download's run wrote: its `.info.json` and thumbnail, both beside the file. */
export async function ownDetails(file: DownloadedFile): Promise<FiledDetails> {
  const thumbnail = file.path.slice(0, -extname(file.path).length) + ".jpg";
  return {
    info: file.info,
    infoJsonPath: join(file.path, "..", basename(file.infoJsonPath)),
    thumbnailPath: (await exists(thumbnail)) ? thumbnail : null,
  };
}

/**
 * A live recording's details, asked of its site again now it is over (or stopped): yt-dlp wrote the
 * run's as the recording began, with the broadcast's length and chapters so far and, on Twitch, no
 * thumbnail yet. The run's own stand when the site can't answer (a failure, a rate limit, a
 * shutdown cutting it short) or answers for another video; a cancel throws.
 */
export async function finishedDetails(
  deps: WorkerDeps,
  url: string,
  own: FiledDetails,
  dir: string,
  run: { logins: readonly SiteLoginSecret[]; signal: AbortSignal },
): Promise<FiledDetails> {
  try {
    await mkdir(dir, { recursive: true });
    const got = await fetchInfoFile(url, {
      binary: deps.ytdlp.binary,
      ...(deps.ytdlp.env === undefined ? {} : { env: deps.ytdlp.env }),
      logins: run.logins,
      ...(deps.ytdlp.jsRuntime === undefined ? {} : { jsRuntime: deps.ytdlp.jsRuntime }),
      signal: run.signal,
      timeoutMs: INFO_TIMEOUT_MS,
      workDir: dir,
      thumbnail: true,
    });
    // The link may name another video by now (a channel live with a new broadcast).
    if (got.info.id !== own.info.id) {
      deps.logger.warn(
        { url, asked: got.info.id, recorded: own.info.id },
        "a recording's details came back for another video; filing its own",
      );
      return own;
    }
    return {
      info: got.info,
      infoJsonPath: got.infoJsonPath,
      thumbnailPath: got.thumbnailPath ?? own.thumbnailPath,
    };
  } catch (err) {
    const cancelled = run.signal.aborted && !(run.signal.reason instanceof ShutdownAbort);
    if (cancelled || !(err instanceof YtDlpError)) throw err;
    deps.logger.warn(
      { err, url },
      "a recording's details could not be asked again; filing its own",
    );
    return own;
  }
}

/**
 * A recording's chapters on its file: those that begin before the file ends, the last ending where
 * it does (the site's last one ends wherever the broadcast had got to when it was asked).
 */
function recordedChapters(chapters: readonly Chapter[], end: number | null): Chapter[] {
  if (end === null) return [...chapters];
  const kept = chapters.filter((c) => c.startTime < end);
  return kept.map((c, i) => ({
    ...c,
    endTime: i === kept.length - 1 ? end : c.endTime === null ? null : Math.min(c.endTime, end),
  }));
}

/**
 * The details a media row takes from `info`, given its file's own length (ffprobe's): a recording
 * (`recorded`) is as long as its file, which is what was recorded, and its chapters end there; any
 * other video keeps its site's length, taking the file's only when the site gave none. A live
 * broadcast's title loses the time yt-dlp adds to it (`broadcastTitle`).
 */
export function filedInfo(
  info: VideoInfo,
  fileDuration: number | null,
  recorded: boolean,
): VideoInfo {
  const duration = recorded ? (fileDuration ?? info.duration) : (info.duration ?? fileDuration);
  return {
    ...info,
    title: broadcastTitle(info),
    duration,
    chapters: recorded ? recordedChapters(info.chapters, duration) : info.chapters,
  };
}

/**
 * A frame of the stored video as its thumbnail, written to `out`, for a video its site gave none:
 * null for a file with no picture (sound alone, or a cover image), and null (logged) when ffmpeg
 * can't take one or a shutdown cuts it short, as the video is stored all the same rather than
 * downloaded again. A cancel (or a lost job) throws, so nothing is stored.
 */
export async function frameThumbnail(
  deps: WorkerDeps,
  input: string,
  probed: MediaInfo,
  out: string,
  signal: AbortSignal,
): Promise<string | null> {
  if (!probed.streams.some((s) => s.type === "video" && !s.attachedPic)) return null;
  try {
    const bytes = await grabFrame(input, {
      binary: deps.ffmpeg.binary,
      ...(deps.ffmpeg.env === undefined ? {} : { env: deps.ffmpeg.env }),
      signal,
      atSeconds: frameAt(probed.duration),
    });
    await writeFile(out, bytes);
    return out;
  } catch (err) {
    if (signal.aborted && !(signal.reason instanceof ShutdownAbort)) throw err;
    deps.logger.warn({ err, input }, "no frame for a video's thumbnail");
    return null;
  }
}
