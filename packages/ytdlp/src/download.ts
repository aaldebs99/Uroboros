import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { checkUrl, commandLine, DEFAULT_BINARY, runtimeArgs, type YtDlpOptions } from "./args.ts";
import { removePartialFiles } from "./cleanup.ts";
import { bringDetails } from "./cookies.ts";
import { YtDlpError } from "./errors.ts";
import { normalizeExtraArgs } from "./flags.ts";
import { VideoInfo } from "./info.ts";
import {
  checkRun,
  DEFAULT_KILL_GRACE_MS,
  DEFAULT_STDERR_TAIL_LINES,
  runProcess,
  stoppedError,
  type RunControl,
  type RunResult,
} from "./process.ts";
import { secretsOf, withRunFiles } from "./runFiles.ts";
import {
  MARKER,
  parseMarkedLine,
  recordingEvent,
  REPORTING_ARGS,
  type FinishedFile,
  type PickedSize,
  type ProgressEvent,
} from "./progress.ts";

export interface DownloadOptions extends YtDlpOptions {
  /** The job's scratch directory (absolute): yt-dlp's working directory and output home. */
  workDir: string;
  /** A yt-dlp format selector (`-f`), such as `bv*[height<=1080]+ba/b`. */
  format: string;
  /** The output template (`-o`), relative to `workDir`. Defaults to `%(id)s.%(ext)s`. */
  outputTemplate?: string;
  /**
   * Receives every progress event, in order. If it throws, the download still runs to the end
   * and then rejects with that error.
   */
  onProgress?: (event: ProgressEvent) => void;
  /**
   * Told the size of what yt-dlp picked for each video, once picked and before it is downloaded,
   * so a caller can stop a run that would be too large (through `signal`). Errors are kept as
   * `onProgress`'s are.
   */
  onSize?: (size: PickedSize) => void;
  /**
   * A live broadcast's time limit, in place of `timeoutMs` from when yt-dlp says what it picked is
   * live (docs/downloads.md "Live links"); reached, the recording stops as `stop` stops it.
   */
  liveTimeoutMs?: number;
  /**
   * Ends a live recording early, keeping what it has: yt-dlp is asked to finish (SIGINT), and the
   * run resolves with its file as if the broadcast had ended.
   */
  stop?: AbortSignal;
  /** How long yt-dlp has to finish once stopped before it is killed as timed out (15 min). */
  stopGraceMs?: number;
  /** How often a live recording reports what it has written (`recording` progress; 5 s). */
  recordingEveryMs?: number;
}

export interface DownloadedFile {
  videoId: string | null;
  /** Absolute path of the final file. */
  path: string;
  /** Absolute path of the `.info.json` yt-dlp wrote beside it. */
  infoJsonPath: string;
  /** That `.info.json`, validated. */
  info: VideoInfo;
}

export interface DownloadResult {
  /** One per downloaded video: one for a video, one per entry for a playlist. */
  files: DownloadedFile[];
  /** The last stderr lines (warnings, say), redacted. */
  stderrTail: string[];
  /**
   * A live recording ended by `stop` or its live limit, before its broadcast did: its file is a
   * part of the broadcast, not its VOD.
   */
  stoppedEarly: boolean;
}

export const DEFAULT_OUTPUT_TEMPLATE = "%(id)s.%(ext)s";

const RECORDING_EVERY_MS = 5000;

/** What a folder's files hold, in bytes: a live recording's progress, which yt-dlp doesn't tell. */
async function written(dir: string): Promise<number> {
  let total = 0;
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const found = await stat(join(dir, name)).catch(() => null);
    if (found?.isFile() === true) total += found.size;
  }
  return total;
}

function invalidOutput(message: string, result: RunResult, cause?: unknown): YtDlpError {
  return new YtDlpError("invalid_output", message, {
    cause,
    exitCode: result.exitCode,
    stderrTail: result.stderrTail,
  });
}

/**
 * Whether `path` lies inside `dir`. The paths come from yt-dlp's own output lines, so a forged one
 * must never make the server store or read a file elsewhere on the disk.
 */
function inside(dir: string, path: string): boolean {
  const rel = relative(resolve(dir), path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** `file` with its details where `bringDetails` put them, for a run that wrote them apart. */
function brought(file: FinishedFile, privateDir: string | null): FinishedFile {
  const { infoJsonPath } = file;
  if (privateDir === null || infoJsonPath === null) return file;
  return dirname(infoJsonPath) === privateDir
    ? { ...file, infoJsonPath: basename(infoJsonPath) }
    : file;
}

async function readInfo(
  workDir: string,
  file: FinishedFile,
  result: RunResult,
): Promise<DownloadedFile> {
  if (file.infoJsonPath === null) {
    throw invalidOutput(`yt-dlp wrote no .info.json for ${file.path}`, result);
  }
  const infoJsonPath = resolve(workDir, file.infoJsonPath);
  const path = resolve(workDir, file.path);
  for (const reported of [path, infoJsonPath]) {
    if (!inside(workDir, reported)) {
      throw invalidOutput(`yt-dlp reported ${reported}, outside the job's folder`, result);
    }
  }
  try {
    const info = VideoInfo.parse(JSON.parse(await readFile(infoJsonPath, "utf8")));
    return { videoId: file.videoId, path, infoJsonPath, info };
  } catch (cause) {
    throw invalidOutput(`unreadable .info.json at ${infoJsonPath}`, result, cause);
  }
}

/**
 * Collects the marked lines of both streams: progress and sizes to the callbacks, files to a list.
 * Once a pick is live, its downloading is `recording`, and `onLive` hears of it.
 */
class Reporter {
  readonly files: FinishedFile[] = [];
  callbackError: { error: unknown } | null = null;
  live = false;

  private readonly onProgress: ((event: ProgressEvent) => void) | undefined;
  private readonly onSize: ((size: PickedSize) => void) | undefined;
  private readonly onLive: (videoId: string | null) => void;

  constructor(
    options: Pick<DownloadOptions, "onProgress" | "onSize">,
    onLive: (videoId: string | null) => void,
  ) {
    this.onProgress = options.onProgress;
    this.onSize = options.onSize;
    this.onLive = onLive;
  }

  readonly line = (line: string): void => {
    const parsed = parseMarkedLine(line);
    if (parsed === null) return;
    if (parsed.type === "file") {
      this.files.push(parsed.file);
      return;
    }
    if (parsed.type === "progress") {
      const { event } = parsed;
      this.report(
        this.live && event.phase === "downloading" ? { ...event, phase: "recording" } : event,
      );
      return;
    }
    if (parsed.size.live && !this.live) {
      this.live = true;
      this.onLive(parsed.size.videoId);
    }
    this.call(() => this.onSize?.(parsed.size));
  };

  report(event: ProgressEvent): void {
    this.call(() => this.onProgress?.(event));
  }

  private call(callback: () => void): void {
    if (this.callbackError !== null) return;
    try {
      callback();
    } catch (error) {
      this.callbackError = { error };
    }
  }
}

/**
 * A live recording's levers: its time limit swapped for the live one, a report of what it has
 * written every `recordingEveryMs`, and `stop`, which interrupts it.
 */
class Recording {
  private control: RunControl | undefined;
  private timer: NodeJS.Timeout | undefined;
  private over = false;
  /** Interrupted (stopped, or at its live limit) rather than ended with its broadcast. */
  stoppedEarly = false;
  private readonly onStop = (): void => {
    this.interrupt();
  };

  constructor(private readonly options: DownloadOptions) {
    options.stop?.addEventListener("abort", this.onStop, { once: true });
  }

  readonly controlled = (control: RunControl): void => {
    this.control = control;
    if (this.options.stop?.aborted === true) this.interrupt();
  };

  private interrupt(): void {
    if (this.control === undefined) return;
    this.stoppedEarly = true;
    this.control.interrupt();
  }

  live(videoId: string | null, reporter: Reporter): void {
    const { liveTimeoutMs, workDir } = this.options;
    if (liveTimeoutMs !== undefined) {
      this.control?.retime(liveTimeoutMs, () => {
        this.interrupt();
      });
    }
    const began = Date.now();
    this.timer = setInterval(() => {
      void written(workDir).then((bytes) => {
        if (!this.over)
          reporter.report(recordingEvent(videoId, bytes, (Date.now() - began) / 1000));
      });
    }, this.options.recordingEveryMs ?? RECORDING_EVERY_MS);
  }

  end(): void {
    this.over = true;
    clearInterval(this.timer);
    this.options.stop?.removeEventListener("abort", this.onStop);
  }
}

/**
 * Downloads `url` (a video, or every entry of a playlist or channel) into `options.workDir` with
 * the given format selector and output template, writing an `.info.json` beside each file; a live
 * broadcast from its start, until it ends or is stopped. Resolves with the final files once yt-dlp
 * has exited cleanly. A cancel or timeout kills the process group and removes the partial files
 * before rejecting.
 */
export async function download(url: string, options: DownloadOptions): Promise<DownloadResult> {
  const target = checkUrl(url);
  const extra = normalizeExtraArgs(options.extraArgs ?? []);
  if (!isAbsolute(options.workDir)) {
    throw new YtDlpError("invalid_arguments", "workDir must be an absolute path");
  }
  const own = [
    "--format",
    options.format,
    "--output",
    options.outputTemplate ?? DEFAULT_OUTPUT_TEMPLATE,
    "--paths",
    options.workDir,
    "--write-info-json",
    "--live-from-start",
    ...REPORTING_ARGS,
    ...runtimeArgs(options.jsRuntime),
  ];
  const recording = new Recording(options);
  const reporter = new Reporter(options, (videoId) => {
    recording.live(videoId, reporter);
  });
  let privateDir: string | null = null;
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
      onStdoutLine: reporter.line,
      onStderrLine: reporter.line,
      keepInTail: (line) => !line.startsWith(MARKER),
      onControl: recording.controlled,
      interruptGraceMs: options.stopGraceMs,
    });
    privateDir = await bringDetails(files, options.workDir);
    return run;
  }).finally(() => {
    recording.end();
  });
  if (result.stopped !== null) {
    await removePartialFiles(options.workDir);
    throw stoppedError(result.stopped, result);
  }
  checkRun(result);
  if (reporter.callbackError !== null) throw reporter.callbackError.error;
  const files = await Promise.all(
    reporter.files.map((file) => readInfo(options.workDir, brought(file, privateDir), result)),
  );
  return { files, stderrTail: result.stderrTail, stoppedEarly: recording.stoppedEarly };
}
