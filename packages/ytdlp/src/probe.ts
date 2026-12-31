import { checkUrl, commandLine, DEFAULT_BINARY, runtimeArgs, type YtDlpOptions } from "./args.ts";
import { YtDlpError } from "./errors.ts";
import { normalizeExtraArgs } from "./flags.ts";
import { parseInfo, type ProbeResult } from "./info.ts";
import { streamFormatArgs, type StreamQuality, type StreamVideoCodec } from "./pullArgs.ts";
import {
  checkRun,
  DEFAULT_KILL_GRACE_MS,
  DEFAULT_STDERR_TAIL_LINES,
  runProcess,
  type RunResult,
} from "./process.ts";
import { secretsOf, withRunFiles } from "./runFiles.ts";

export interface ProbeOptions extends YtDlpOptions {
  /**
   * List a playlist's or channel's entries without resolving each one (`--flat-playlist`): one
   * page fetch instead of one per entry, at the cost of stub entries.
   */
  flat?: boolean;
  /**
   * Probe a stream's link (docs/streams.md): the one video, the formats a stream at this quality
   * takes of these video codecs, and a scheduled stream's JSON though it has no formats yet.
   */
  stream?: { quality: StreamQuality; videoCodecs: readonly StreamVideoCodec[] };
  /**
   * Ask for a live broadcast from its start (a pasted link to download; docs/downloads.md "Live
   * links"): Twitch answers with the broadcast's VOD, YouTube with its rewind; a site that keeps
   * neither fails it (`notFromStart`).
   */
  liveFromStart?: boolean;
  /**
   * The one video, as a download with this format selector would take it (a format profile's, its
   * order in `extraArgs`): the chosen format's height and the rest, so the server can tell whether
   * a better copy than the stored one has appeared (docs/automation.md).
   */
  format?: string;
  /** Hears yt-dlp's answer as it came, before it is checked (a stream keeps it for its pull). */
  onAnswer?: (raw: unknown) => void;
  /**
   * How the server itself has yt-dlp ask (a Twitch session skipping ads, docs/streams.md "Twitch
   * ads"): through a proxy, with headers and extractor arguments. Never a person's: a profile's
   * arguments go through `extraArgs`, which the allowlist checks.
   */
  via?: { proxy?: string; headers?: Record<string, string>; extractorArgs?: readonly string[] };
}

/** `via` as yt-dlp's arguments. */
function viaArgs(via: NonNullable<ProbeOptions["via"]>): string[] {
  return [
    ...(via.proxy === undefined ? [] : ["--proxy", via.proxy]),
    ...Object.entries(via.headers ?? {}).flatMap(([k, v]) => ["--add-headers", `${k}:${v}`]),
    ...(via.extractorArgs ?? []).flatMap((a) => ["--extractor-args", a]),
  ];
}

function parseJson(text: string, result: RunResult): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new YtDlpError("invalid_output", "yt-dlp printed something other than JSON", {
      cause,
      exitCode: result.exitCode,
      stderrTail: result.stderrTail,
    });
  }
}

/**
 * Asks yt-dlp what is behind `url` (a video, a playlist or a channel) without downloading it, and
 * returns the validated, typed answer.
 */
export async function probe(url: string, options: ProbeOptions = {}): Promise<ProbeResult> {
  const target = checkUrl(url);
  const extra = normalizeExtraArgs(options.extraArgs ?? []);
  const own = [
    "--dump-single-json",
    // Kept with a person's cookies: that a site no longer accepts them is said in a warning alone.
    ...(options.cookies === undefined ? ["--no-warnings"] : []),
    "--no-progress",
    ...runtimeArgs(options.jsRuntime),
  ];
  if (options.flat === true) own.push("--flat-playlist");
  if (options.liveFromStart === true) own.push("--live-from-start");
  if (options.format !== undefined) own.push("--no-playlist", "--format", options.format);
  if (options.stream !== undefined) {
    const { quality, videoCodecs } = options.stream;
    own.push(
      "--no-playlist",
      "--ignore-no-formats-error",
      ...streamFormatArgs(quality, videoCodecs),
    );
  }
  if (options.via !== undefined) own.push(...viaArgs(options.via));
  return withRunFiles(options, async (files) => {
    const result = await runProcess({
      binary: options.binary ?? DEFAULT_BINARY,
      args: commandLine(files, own, extra, target),
      secrets: secretsOf(options),
      env: options.env,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      killGraceMs: options.killGraceMs ?? DEFAULT_KILL_GRACE_MS,
      stderrTailLines: options.stderrTailLines ?? DEFAULT_STDERR_TAIL_LINES,
    });
    const json = parseJson(checkRun(result), result);
    options.onAnswer?.(json);
    try {
      return parseInfo(json);
    } catch (cause) {
      throw new YtDlpError("invalid_output", "yt-dlp's JSON is not an info document", {
        cause,
        exitCode: result.exitCode,
        stderrTail: result.stderrTail,
      });
    }
  });
}
