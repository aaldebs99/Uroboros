import type { Scenario } from "@uroboros/ytdlp/testing";
import type { Kysely } from "kysely";
import type { Database } from "../src/db/schema.ts";
import type { ProfileArgs } from "../src/downloads/profiles.ts";
import type { FetchJob } from "../src/downloads/queues.ts";
import { useCookies } from "../src/downloads/withCookies.ts";
import { saveCookies } from "../src/siteCookies/store.ts";
import { createCancelRegistry, fetchProcessor } from "../src/worker/fetch.ts";
import { signedIn, type SignedIn } from "./auth.ts";
import { downloadScenario, fetchJob, queuedFetch } from "./fetchJobs.ts";
import type { workerHarness } from "./workerDeps.ts";

/** The key tests seal cookies with; give it to the job's deps as `ytdlp.secretsKey`. */
export const COOKIES_KEY = Buffer.alloc(32, 6);
/** The value every saved cookie carries: nothing but the run's own private file may ever hold it. */
export const MARKER = "MARKER-c00kie-value";

export const cookiesText = (site: string, value = MARKER) =>
  `# Netscape HTTP Cookie File\n.${site}\tTRUE\t/\tTRUE\t0\tSID\t${value}\n`;

/** Saves cookies for `site` as the person would in Settings. */
export const haveCookies = (db: Kysely<Database>, userId: string, site: string, value = MARKER) =>
  saveCookies(db, COOKIES_KEY, userId, site, cookiesText(site, value));

export const downloadOf = (db: Kysely<Database>, userId: string, videoId: string) =>
  db
    .selectFrom("downloads")
    .selectAll()
    .where("user_id", "=", userId)
    .where("video_id", "=", videoId)
    .orderBy("created_at", "desc")
    .executeTakeFirstOrThrow();

/** The fetch job a dispatch adds for this download as it is now. */
export async function jobOf(
  db: Kysely<Database>,
  userId: string,
  videoId: string,
): Promise<FetchJob> {
  const row = await downloadOf(db, userId, videoId);
  return {
    fetchKey: row.fetch_key,
    extractor: row.extractor,
    videoId: row.video_id,
    url: row.url,
    profileId: row.profile_id,
    profileName: "p",
    revision: row.profile_revision,
    args: row.args as ProfileArgs,
  };
}

/** queuedFetch's links are all http://127.0.0.1:18765/<video>.mp4. */
export const FETCH_SITE = "127.0.0.1";
/** yt-dlp at a login wall. */
export const WALL: Scenario = {
  steps: [{ stderr: "ERROR: [x] 1: This video is only available for registered users\n" }],
  exitCode: 1,
};

/** People, their failed downloads and fetches run with the key their cookies are sealed with. */
export function cookieFetches(db: Kysely<Database>, h: Awaited<ReturnType<typeof workerHarness>>) {
  let n = 0;
  const person = async (cookies = true): Promise<SignedIn> => {
    const u = await signedIn(db, { username: `fc${String(++n)}` });
    if (cookies) await haveCookies(db, u.userId, FETCH_SITE);
    return u;
  };
  /** Runs the download's fetch as it stands, answered by `scenario`; its yt-dlp's arguments. */
  const runFetch = async (u: SignedIn, video: string, scenario: Scenario, attemptsMade = 0) => {
    const base = await h.deps(scenario);
    const deps = { ...base, ytdlp: { ...base.ytdlp, secretsKey: COOKIES_KEY } };
    const job = fetchJob(await jobOf(db, u.userId, video), attemptsMade);
    const error = await fetchProcessor(
      deps,
      createCancelRegistry(),
    )(job).then(
      () => null,
      (err: unknown) => err,
    );
    return { error, argvs: await h.lastArgvs() };
  };
  return {
    person,
    runFetch,
    /** The clip's download, keeping the cookies it was given (`lastCopied("seen")`). */
    seen: () => downloadScenario([{ copyArgFile: "--cookies", as: "seen" }]),
    /** The person's yes to their cookies for it. */
    yes: async (u: SignedIn, video: string) =>
      useCookies(h.ctx, COOKIES_KEY, u.userId, {
        kind: "download",
        id: (await downloadOf(db, u.userId, video)).id,
      }),
    /** A download of `video` that failed at a login wall. */
    failed: async (u: SignedIn, video: string): Promise<void> => {
      await queuedFetch(db, video, [u]);
      await runFetch(u, video, WALL);
      const { state, error_kind } = await downloadOf(db, u.userId, video);
      if (state !== "failed" || error_kind !== "login_required")
        throw new Error(`${video} is ${state}, ${String(error_kind)}`);
    },
  };
}
