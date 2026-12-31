import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_PROFILE_SUBTITLES } from "@uroboros/contract";
import {
  fetchInfoFile,
  fetchSubtitleTracks,
  pickSubtitles,
  picksExpired,
  YtDlpError,
  type DownloadedFile,
  type SignIn,
  type SubtitleChoice,
  type SubtitlePick,
  type VideoInfo,
} from "@uroboros/ytdlp";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { subtitleChoiceOf, subtitlePacing } from "../downloads/profiles.ts";
import type { FetchJob } from "../downloads/queues.ts";
import { activeCooldown, noteRateLimitLogged, siteOf } from "../downloads/rateLimits.ts";
import type { WorkerDeps } from "./deps.ts";
import { ShutdownAbort } from "./fetchStops.ts";
import { SUBTITLE_FAILED, type FoundSubtitle, type SubtitleOutcome } from "./subtitles.ts";

/**
 * A video's subtitles, fetched apart from its media (docs/library.md "Subtitles and chapters"):
 * the tracks its profile wants that it lacks are picked from its details (`pickSubtitles`: its
 * own subtitles in a language, else the captions of what is spoken in it, never a translation)
 * and fetched from those details, so the site is asked for the tracks alone.
 */

/**
 * How long the video's details may take before the subtitles go without (a probe's limit), or a
 * finished recording keeps the details it began with (`filedDetails.ts`).
 */
export const INFO_TIMEOUT_MS = 120_000;

/** What a download queued before profiles had subtitles fetches: English, automatic captions too. */
export const DEFAULT_SUBTITLE_CHOICE: SubtitleChoice = {
  languages: DEFAULT_PROFILE_SUBTITLES.languages,
  automatic: DEFAULT_PROFILE_SUBTITLES.automatic,
};

/** The languages a video already has subtitles in, by its media row or its extractor's id. */
export async function storedLangs(
  db: Kysely<Database>,
  video: { mediaId: string } | { extractor: string; videoId: string },
): Promise<string[]> {
  let query = db
    .selectFrom("subtitles as s")
    .innerJoin("media as m", "m.id", "s.media_id")
    .select("s.lang");
  query =
    "mediaId" in video
      ? query.where("m.id", "=", video.mediaId)
      : query.where("m.extractor", "=", video.extractor).where("m.video_id", "=", video.videoId);
  return (await query.execute()).map((r) => r.lang);
}

/** The yt-dlp settings a subtitle run takes, signed in as `signIn` says. */
function runOptions(deps: WorkerDeps, signIn: SignIn) {
  return {
    binary: deps.ytdlp.binary,
    ...(deps.ytdlp.env === undefined ? {} : { env: deps.ytdlp.env }),
    ...signIn,
    ...(deps.ytdlp.jsRuntime === undefined ? {} : { jsRuntime: deps.ytdlp.jsRuntime }),
  };
}

export interface PickedSubtitles {
  /** What was picked to fetch: none means the video has nothing the choice wants. */
  picks: SubtitlePick[];
  /** The tracks fetched, to store. */
  found: FoundSubtitle[];
  /** Why some or all picks weren't fetched: the details, the site refusing a track, or the run. */
  failure: YtDlpError | null;
}

/**
 * Picks the tracks of `choice` the video lacks (`have`) from its details and fetches them into a
 * folder under `dir`. The details are asked for anew first when there are none (`infoJsonPath`
 * null) or the picked tracks' links have run out (a long download, a live recording). A failure
 * of yt-dlp's is returned, beside the tracks it did fetch; a stop (`signal`) throws.
 */
export async function fetchPicked(
  deps: WorkerDeps,
  i: {
    url: string;
    info: VideoInfo | null;
    infoJsonPath: string | null;
    choice: SubtitleChoice;
    have: readonly string[];
    dir: string;
    signIn: SignIn;
    pacing: readonly string[];
    signal?: AbortSignal | undefined;
    /** The details' run's limit (`INFO_TIMEOUT_MS`). */
    infoTimeoutMs?: number;
  },
): Promise<PickedSubtitles> {
  const options = { ...runOptions(deps, i.signIn), ...(i.signal ? { signal: i.signal } : {}) };
  let info = i.info;
  let infoJsonPath = i.infoJsonPath;
  let picks = info === null ? [] : pickSubtitles(info, i.choice, i.have);
  if (info === null || infoJsonPath === null || picksExpired(info, picks, Date.now())) {
    const workDir = join(i.dir, "info");
    await mkdir(workDir, { recursive: true });
    try {
      // Only its pacing of requests: the details are pages, not subtitles.
      const extraArgs = i.pacing.filter((a) => a.startsWith("--sleep-requests"));
      const timeoutMs = i.infoTimeoutMs ?? INFO_TIMEOUT_MS;
      ({ info, infoJsonPath } = await fetchInfoFile(i.url, {
        ...options,
        workDir,
        extraArgs,
        timeoutMs,
      }));
    } catch (err) {
      if (!(err instanceof YtDlpError) || i.signal?.aborted === true) throw err;
      return { picks: [], found: [], failure: err };
    }
    picks = pickSubtitles(info, i.choice, i.have);
  }
  if (picks.length === 0) return { picks, found: [], failure: null };
  const outDir = join(i.dir, "subtitles");
  await mkdir(outDir, { recursive: true });
  const got = await fetchSubtitleTracks(infoJsonPath, picks, {
    ...options,
    outDir,
    pacing: i.pacing,
  });
  const found = got.tracks.map((t) => ({ lang: t.lang, path: t.path, automatic: t.automatic }));
  return { picks, found, failure: got.failure };
}

/** Which cooldown a rate limit starts: the subtitles', or the whole site's (its pages refused). */
export const limitScope = (err: YtDlpError): "subtitles" | "site" =>
  err.stderrTail.some((l) => l.includes(SUBTITLE_FAILED)) ? "subtitles" : "site";

/** How a fetch's subtitles went, and what it stores of them. */
export interface SubtitleStep {
  outcome: SubtitleOutcome;
  found: FoundSubtitle[];
  /** For `held`: when the cooldown that held them ends. */
  heldUntil: Date | null;
  /** The logged limit that held them, to name the video once it is stored. */
  limitEventId: string | null;
}

/** When the subtitles a person's own account was refused are asked for again, without it. */
const LATER_MS = 15 * 60 * 1000;

const NONE: SubtitleStep = { outcome: "none", found: [], heldUntil: null, limitEventId: null };

/**
 * A fetch's subtitles, after its media run and before it stores the file (whose `.info.json`
 * they are picked from): `none` when the profile wants none or the video has none it lacks;
 * `held` while the site's subtitles cool down, or when the site rate-limits them now (starting
 * that cooldown); `later` when a shutdown cuts them short; else `fetched`. Any other failure
 * stores the video without them.
 */
export async function subtitleStep(
  deps: WorkerDeps,
  data: FetchJob,
  file: DownloadedFile,
  dir: string,
  run: { signIn: SignIn; signal: AbortSignal; title: string | null },
): Promise<SubtitleStep> {
  const choice = subtitleChoiceOf(data.args);
  if (choice === null) return NONE;
  try {
    const have = await storedLangs(deps.db, { extractor: data.extractor, videoId: data.videoId });
    if (pickSubtitles(file.info, choice, have).length === 0) return NONE;
    const site = siteOf(data.url);
    // The server's limit, not that of a person asked as themselves (docs/downloads.md "Cookies").
    const cooling =
      run.signIn.cookies === undefined ? await activeCooldown(deps.db, site, "subtitles") : null;
    if (cooling !== null) return { ...NONE, outcome: "held", heldUntil: cooling };
    const got = await fetchPicked(deps, {
      url: data.url,
      info: file.info,
      infoJsonPath: file.infoJsonPath,
      choice,
      have,
      dir,
      signIn: run.signIn,
      pacing: subtitlePacing(data.args),
      signal: run.signal,
    });
    if (got.failure === null) {
      return got.picks.length === 0 ? NONE : { ...NONE, outcome: "fetched", found: got.found };
    }
    if (got.failure.kind !== "rate_limited") {
      deps.logger.warn({ err: got.failure, fetchKey: data.fetchKey }, "fetching subtitles failed");
      return { ...NONE, outcome: got.found.length > 0 ? "fetched" : "none", found: got.found };
    }
    deps.logger.warn({ err: got.failure }, "the site rate-limited subtitles; fetching them later");
    // A person's account was limited, not the server: their job asks later, without cookies.
    if (run.signIn.cookies !== undefined) {
      const heldUntil = new Date(Date.now() + LATER_MS);
      return { ...NONE, outcome: "later", found: got.found, heldUntil };
    }
    const logged = await noteRateLimitLogged(
      deps.db,
      site,
      limitScope(got.failure),
      got.failure.retryAfterMs,
      { source: "subtitles", message: got.failure.message, url: data.url, title: run.title },
    );
    return {
      outcome: "held",
      found: got.found,
      heldUntil: logged.until,
      limitEventId: logged.eventId,
    };
  } catch (err) {
    // The video is in: a shutdown stores it and leaves its subtitles to their job, rather than
    // send it back to the queue to be downloaded again.
    if (run.signal.reason instanceof ShutdownAbort) {
      return { ...NONE, outcome: "later", heldUntil: new Date() };
    }
    // The video is what was asked for: subtitles that can't be had don't cost it.
    if (run.signal.aborted) throw err;
    deps.logger.warn({ err, fetchKey: data.fetchKey }, "fetching subtitles failed");
    return NONE;
  }
}
