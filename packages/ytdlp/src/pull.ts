import {
  checkUrl,
  commandLine,
  DEFAULT_BINARY,
  loadedCommandLine,
  runtimeArgs,
  type RunFiles,
  type YtDlpOptions,
} from "./args.ts";
import { classifyFailure, cooldownHintMs, failureMessage, YtDlpError } from "./errors.ts";
import { pullFfmpegArgs, pullYtdlpArgs, type PullPlan } from "./pullArgs.ts";
import { withInfoFile } from "./replay.ts";
import { secretsOf, withRunFiles } from "./runFiles.ts";
import { meaningfulLine, spawnStream, type StreamExit } from "./streamProcess.ts";

/** How a pull is started: yt-dlp's usual options, and the ffmpeg its stdout is piped into. */
export interface PullOptions extends Omit<YtDlpOptions, "extraArgs" | "timeoutMs"> {
  ffmpeg: { binary: string; env?: Readonly<Record<string, string>> };
  /**
   * An answer yt-dlp gave for the link before (`streamReplay`'s), loaded rather than extracting
   * the link again: the run starts seconds sooner.
   */
  replay?: Record<string, unknown>;
}

export interface PullEnd {
  /** Whether the signal stopped it; otherwise the source ended (a video's end, a broadcast's). */
  stopped: boolean;
}

/** yt-dlp's failure, classified from its stderr as a download's would be. */
function ytdlpError(exit: StreamExit): YtDlpError {
  const kind = classifyFailure(exit.code, exit.stderrTail);
  return new YtDlpError(kind, failureMessage(exit.code, exit.stderrTail), {
    exitCode: exit.code,
    stderrTail: exit.stderrTail,
    retryAfterMs: kind === "rate_limited" ? cooldownHintMs(exit.stderrTail) : null,
  });
}

/** How the two processes ended, as the pull's end or the failure it ended with. */
function endOf(stopped: boolean, ytdlp: StreamExit, ffmpeg: StreamExit): PullEnd {
  if (stopped) return { stopped: true };
  if (ytdlp.code !== 0 && !ytdlp.stopped) throw ytdlpError(ytdlp);
  if (ffmpeg.code !== 0 && !ffmpeg.stopped) {
    throw new YtDlpError("unknown", `ffmpeg: ${meaningfulLine(ffmpeg.stderrTail)}`, {
      exitCode: ffmpeg.code,
      stderrTail: ffmpeg.stderrTail,
    });
  }
  return { stopped: false };
}

/** What both processes share: the stop signal and the kill grace. */
function shared(options: PullOptions, signal: AbortSignal) {
  return {
    signal,
    ...(options.killGraceMs === undefined ? {} : { killGraceMs: options.killGraceMs }),
  };
}

const envOf = (env: Readonly<Record<string, string>> | undefined) =>
  env === undefined ? {} : { env };

/**
 * Pulls `url` as a stream (docs/streams.md): yt-dlp writes it as MPEG-TS on stdout, which is piped
 * into ffmpeg, whose fragmented MP4 `consume` reads as it comes. Ends when the source does, or
 * when the signal stops both processes; throws yt-dlp's classified failure, else ffmpeg's. When
 * ffmpeg exits, yt-dlp is stopped; when `consume` throws, both are, and its error is rethrown.
 */
export function pull(
  url: string,
  plan: PullPlan,
  options: PullOptions,
  consume: (fmp4: AsyncIterable<Buffer>) => Promise<void>,
): Promise<PullEnd> {
  const target = checkUrl(url);
  const { replay } = options;
  if (replay === undefined)
    return pullWith(options, plan, consume, (files, own) => commandLine(files, own, [], target));
  return withInfoFile(replay, (infoFile) =>
    pullWith(options, plan, consume, (files, own) => loadedCommandLine(files, own, infoFile)),
  );
}

/** The pull itself, yt-dlp's command line from `line`. */
function pullWith(
  options: PullOptions,
  plan: PullPlan,
  consume: (fmp4: AsyncIterable<Buffer>) => Promise<void>,
  line: (files: RunFiles, own: string[]) => string[],
): Promise<PullEnd> {
  return withRunFiles(options, async (files) => {
    const stop = new AbortController();
    const caller = options.signal;
    const stopBoth = () => {
      stop.abort();
    };
    if (caller?.aborted === true) stopBoth();
    caller?.addEventListener("abort", stopBoth, { once: true });
    const own = [...pullYtdlpArgs(plan), ...runtimeArgs(options.jsRuntime)];
    const ytdlp = spawnStream({
      binary: options.binary ?? DEFAULT_BINARY,
      args: line(files, own),
      ...envOf(options.env),
      ...shared(options, stop.signal),
      secrets: secretsOf(options),
    });
    const ffmpeg = spawnStream({
      binary: options.ffmpeg.binary,
      args: pullFfmpegArgs(plan),
      ...envOf(options.ffmpeg.env),
      ...shared(options, stop.signal),
      stdin: ytdlp.stdout,
    });
    // With ffmpeg gone, nothing reads yt-dlp's output: it can only block.
    const ffmpegExit = ffmpeg.exited.finally(() => {
      ytdlp.stop();
    });
    // An ffmpeg that never started rejects this before anything awaits it: handled here, the pull
    // still throws its spawn_failed below rather than the process dying of an unhandled rejection.
    ffmpegExit.catch(() => undefined);
    try {
      await consume(ffmpeg.stdout);
    } catch (err) {
      stopBoth();
      await Promise.allSettled([ytdlp.exited, ffmpegExit]);
      throw err;
    } finally {
      caller?.removeEventListener("abort", stopBoth);
    }
    const [y, f] = await Promise.all([ytdlp.exited, ffmpegExit]);
    return endOf(caller?.aborted === true, y, f);
  });
}
