import { readdir, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { checkUrl, commandLine, DEFAULT_BINARY, runtimeArgs, type YtDlpOptions } from "./args.ts";
import { bringDetails } from "./cookies.ts";
import { DEFAULT_OUTPUT_TEMPLATE } from "./download.ts";
import { YtDlpError } from "./errors.ts";
import { normalizeExtraArgs } from "./flags.ts";
import { VideoInfo } from "./info.ts";
import {
  checkRun,
  DEFAULT_KILL_GRACE_MS,
  DEFAULT_STDERR_TAIL_LINES,
  runProcess,
  stoppedError,
} from "./process.ts";
import { secretsOf, withRunFiles } from "./runFiles.ts";

/** The thumbnail as the downloads write it: converted to JPEG (`downloads/profiles.ts`). */
const THUMBNAIL_ARGS = ["--write-thumbnail", "--convert-thumbnails", "jpg"];

export interface InfoFileOptions extends YtDlpOptions {
  /** The job's scratch directory (absolute): yt-dlp's working directory and output home. */
  workDir: string;
  /** Also write the video's thumbnail, as a JPEG beside the details. */
  thumbnail?: boolean;
}

export interface InfoFile {
  /** The video's details, as yt-dlp wrote them. */
  info: VideoInfo;
  /** The `.info.json` itself, for a later run to load (`fetchSubtitleTracks`). */
  infoJsonPath: string;
  /** The thumbnail yt-dlp wrote, when asked for one and the video has one; else null. */
  thumbnailPath: string | null;
}

/**
 * Asks the site for a video's details alone (`--skip-download --write-info-json`, nothing else
 * fetched), into `options.workDir`: what a subtitle job reads to pick the tracks it then fetches
 * from them (docs/downloads.md "Rate limits"), and what a finished live recording is filed from,
 * its thumbnail too (`thumbnail`; docs/downloads.md "Live links"). `extraArgs` are only ever a
 * profile's pacing.
 */
export async function fetchInfoFile(url: string, options: InfoFileOptions): Promise<InfoFile> {
  const target = checkUrl(url);
  const extra = normalizeExtraArgs(options.extraArgs ?? []);
  if (!isAbsolute(options.workDir)) {
    throw new YtDlpError("invalid_arguments", "workDir must be an absolute path");
  }
  const own = [
    "--skip-download",
    "--write-info-json",
    "--output",
    DEFAULT_OUTPUT_TEMPLATE,
    "--paths",
    options.workDir,
    ...(options.thumbnail === true ? THUMBNAIL_ARGS : []),
    ...runtimeArgs(options.jsRuntime),
  ];
  const result = await withRunFiles(options, async (files) => {
    const run = await runProcess({
      binary: options.binary ?? DEFAULT_BINARY,
      args: commandLine(files, own, extra, target),
      secrets: secretsOf(options),
      cwd: options.workDir,
      env: options.env,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      killGraceMs: options.killGraceMs ?? DEFAULT_KILL_GRACE_MS,
      stderrTailLines: options.stderrTailLines ?? DEFAULT_STDERR_TAIL_LINES,
    });
    await bringDetails(files, options.workDir);
    return run;
  });
  if (result.stopped !== null) throw stoppedError(result.stopped, result);
  checkRun(result);
  const names = (await readdir(options.workDir)).sort();
  const infoName = names.find((n) => n.endsWith(".info.json"));
  const details = { exitCode: result.exitCode, stderrTail: result.stderrTail };
  if (infoName === undefined) {
    throw new YtDlpError("invalid_output", "yt-dlp wrote no .info.json", details);
  }
  const infoJsonPath = join(options.workDir, infoName);
  let info: VideoInfo;
  try {
    info = VideoInfo.parse(JSON.parse(await readFile(infoJsonPath, "utf8")));
  } catch (cause) {
    throw new YtDlpError("invalid_output", `unreadable .info.json ${infoName}`, {
      ...details,
      cause,
    });
  }
  const thumbName = options.thumbnail === true ? names.find((n) => n.endsWith(".jpg")) : undefined;
  return {
    info,
    infoJsonPath,
    thumbnailPath: thumbName === undefined ? null : join(options.workDir, thumbName),
  };
}
