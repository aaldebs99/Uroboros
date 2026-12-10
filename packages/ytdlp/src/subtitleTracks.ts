import { readdir, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { DEFAULT_BINARY, loadedCommandLine, runtimeArgs, type YtDlpOptions } from "./args.ts";
import { DEFAULT_OUTPUT_TEMPLATE } from "./download.ts";
import { classifyFailure, cooldownHintMs, YtDlpError } from "./errors.ts";
import { normalizeExtraArgs } from "./flags.ts";
import {
  checkRun,
  DEFAULT_KILL_GRACE_MS,
  DEFAULT_STDERR_TAIL_LINES,
  runProcess,
  stoppedError,
} from "./process.ts";
import { withInfoFile } from "./replay.ts";
import { secretsOf, withRunFiles } from "./runFiles.ts";
import type { SubtitlePick } from "./subtitlePicks.ts";

export interface SubtitleTracksOptions extends Omit<YtDlpOptions, "extraArgs"> {
  /** Where yt-dlp writes the files (absolute), and its working directory. */
  outDir: string;
  /**
   * The profile's own flags; only those that pace caption requests (`--sleep-requests`,
   * `--sleep-subtitles`) are passed on, checked against the allowlist.
   */
  pacing?: readonly string[];
}

/** A track yt-dlp wrote: what was picked, and its file (`<id>.<key>.vtt`). */
export interface FetchedTrack extends SubtitlePick {
  path: string;
}

export interface SubtitleTracks {
  /** The picked tracks yt-dlp wrote, in the picks' order. */
  tracks: FetchedTrack[];
  /** Why some or all of them aren't there: the run failed, or the site refused a track. */
  failure: YtDlpError | null;
}

/** yt-dlp's words when it couldn't fetch a subtitle (`WARNING:` under `--ignore-errors`). */
const TRACK_FAILED = /^(?:WARNING|ERROR): (Unable to download video subtitles for .*)$/;
const PLAIN_KEY = /^[\w-]+$/;
/** The flags of a profile's that pace a subtitle run. */
const PACING = new Set(["--sleep-requests", "--sleep-subtitles"]);
/** A subtitle run's own limit: a few small files, never the media fetch's hours. */
const SUBTITLES_TIMEOUT_MS = 30 * 60 * 1000;

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The picked keys of one of yt-dlp's lists (`subtitles`, `automatic_captions`), and no others. */
function only(list: unknown, keys: readonly string[]): Json {
  if (!isObject(list)) return {};
  return Object.fromEntries(keys.flatMap((k) => (list[k] === undefined ? [] : [[k, list[k]]])));
}

/**
 * The details to load: the picked tracks alone, and without the page's address, so a failed track
 * can't send yt-dlp back to extract the page (and ask for the track again) behind our back.
 */
function trimmed(raw: Json, picks: readonly SubtitlePick[]): Json {
  const {
    webpage_url: _page,
    original_url: _original,
    requested_subtitles: _requested,
    ...rest
  } = raw;
  const own = picks.filter((p) => !p.automatic).map((p) => p.key);
  const automatic = picks.filter((p) => p.automatic).map((p) => p.key);
  return {
    ...rest,
    subtitles: only(raw.subtitles, own),
    automatic_captions: only(raw.automatic_captions, automatic),
  };
}

/** The wrapper's own arguments for the picks. */
function ownArgs(picks: readonly SubtitlePick[], options: SubtitleTracksOptions): string[] {
  const pacing = normalizeExtraArgs(options.pacing ?? []).filter((a) =>
    PACING.has(a.split("=", 1)[0] ?? ""),
  );
  return [
    // Every track is tried, each one that fails a warning, so one refusal doesn't cost the rest.
    "--ignore-errors",
    "--skip-download",
    ...(picks.some((p) => !p.automatic) ? ["--write-subs"] : []),
    ...(picks.some((p) => p.automatic) ? ["--write-auto-subs"] : []),
    `--sub-langs=${picks.map((p) => p.key).join(",")}`,
    "--convert-subs=vtt",
    "--output",
    DEFAULT_OUTPUT_TEMPLATE,
    "--paths",
    options.outDir,
    ...runtimeArgs(options.jsRuntime),
    ...pacing,
  ];
}

/** The tracks the site refused, as one failure classified from yt-dlp's words; null if none. */
function refused(stderr: readonly string[]): YtDlpError | null {
  const lines = stderr.flatMap((line) => {
    const m = TRACK_FAILED.exec(line);
    return m?.[1] === undefined ? [] : [m[1]];
  });
  const first = lines[0];
  if (first === undefined) return null;
  const kind = classifyFailure(1, lines);
  return new YtDlpError(kind, first, {
    exitCode: 0,
    stderrTail: [...stderr],
    retryAfterMs: kind === "rate_limited" ? cooldownHintMs(stderr) : null,
  });
}

/**
 * Fetches the picked subtitles of a video whose details a run just wrote (`infoJsonPath`, its
 * `.info.json`): yt-dlp loads them (`--load-info-json`), cut down to the picked tracks, and writes
 * each as `<id>.<key>.vtt` into `outDir`, asking the site for nothing but those tracks. A track
 * the site refuses, or a run that fails, is returned as the `failure` beside the tracks it did
 * write; a stopped run (`signal`, the 30-minute limit) throws as any run does, and so do keys
 * yt-dlp would read as a pattern.
 */
export async function fetchSubtitleTracks(
  infoJsonPath: string,
  picks: readonly SubtitlePick[],
  options: SubtitleTracksOptions,
): Promise<SubtitleTracks> {
  if (picks.length === 0) return { tracks: [], failure: null };
  if (!isAbsolute(options.outDir)) {
    throw new YtDlpError("invalid_arguments", "outDir must be an absolute path");
  }
  const bad = picks.find((p) => !PLAIN_KEY.test(p.key));
  if (bad !== undefined) {
    throw new YtDlpError("invalid_arguments", `not a plain subtitle key: ${bad.key.slice(0, 50)}`);
  }
  const raw: unknown = JSON.parse(await readFile(infoJsonPath, "utf8"));
  if (!isObject(raw)) throw new YtDlpError("invalid_output", "the info is not an object");
  const own = ownArgs(picks, options);
  const result = await withInfoFile(trimmed(raw, picks), (infoFile) =>
    withRunFiles(options, (files) =>
      runProcess({
        binary: options.binary ?? DEFAULT_BINARY,
        args: loadedCommandLine(files, own, infoFile),
        secrets: secretsOf(options),
        cwd: options.outDir,
        env: options.env,
        signal: options.signal,
        timeoutMs: options.timeoutMs ?? SUBTITLES_TIMEOUT_MS,
        killGraceMs: options.killGraceMs ?? DEFAULT_KILL_GRACE_MS,
        stderrTailLines: options.stderrTailLines ?? DEFAULT_STDERR_TAIL_LINES,
      }),
    ),
  );
  if (result.stopped !== null) throw stoppedError(result.stopped, result);
  let failure: YtDlpError | null;
  try {
    checkRun(result);
    failure = refused(result.stderrTail);
  } catch (err) {
    if (!(err instanceof YtDlpError)) throw err;
    failure = err;
  }
  const names = new Set(await readdir(options.outDir));
  const tracks = picks.flatMap((p) => {
    const name = [...names].find((n) => n.endsWith(`.${p.key}.vtt`));
    return name === undefined ? [] : [{ ...p, path: join(options.outDir, name) }];
  });
  return { tracks, failure };
}
