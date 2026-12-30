import { fixture, type Scenario } from "@uroboros/ytdlp/testing";
import { dispatchFor, queueDownload } from "../src/downloads/dispatch.ts";
import type { FetchJob, RefetchCheckJob } from "../src/downloads/queues.ts";
import type { WorkerDeps } from "../src/worker/deps.ts";
import { createCancelRegistry, fetchProcessor } from "../src/worker/fetch.ts";
import { signedIn, type SignedIn } from "./auth.ts";
import { seededDefault } from "./downloads.ts";
import { downloadScenario, fetchJob } from "./fetchJobs.ts";
import { liveJobs } from "./jobs.ts";
import { insertSubscription } from "./listings.ts";
import type { TestDb } from "./testDb.ts";
import type { workerHarness } from "./workerDeps.ts";

/** What the better-copy tests share (docs/automation.md "A better copy"). */

export const HOUR = 3_600_000;
export const HOURS = [1, 6, 24];

export function refetchKit(env: () => { t: TestDb; h: Awaited<ReturnType<typeof workerHarness>> }) {
  let n = 0;
  // Read as each helper runs: a test file's database and harness are made in its beforeAll.
  const db = () => env().t.db;
  const user = (): Promise<SignedIn> => signedIn(db(), { username: `arf${String(++n)}` });
  const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");

  /** Deps whose yt-dlp replays `scenario`, asking again `hours` after a download. */
  async function deps(scenario: Scenario, hours: readonly number[] = HOURS): Promise<WorkerDeps> {
    return { ...(await env().h.deps(scenario)), autoRefetchHours: hours };
  }

  /** Runs every fetch queued now, then forgets its job. */
  async function fetchAll(d: WorkerDeps) {
    for (const j of await liveJobs(db(), "download")) {
      await fetchProcessor(d, createCancelRegistry())(fetchJob(j.data as FetchJob));
      await db()
        .deleteFrom("jobs")
        .where("queue", "=", "download")
        .where("key", "=", j.key)
        .execute();
    }
  }

  /** YouTube's format 137 as yt-dlp lists it, its file last modified at `lmt`. */
  const format137 = (lmt: string) => ({
    format_id: "137",
    formats: [
      {
        format_id: "137",
        protocol: "https",
        filesize: 1000,
        url: `https://rr1.googlevideo.example/videoplayback?itag=137&lmt=${lmt}`,
      },
    ],
  });

  /**
   * A YouTube video `u`'s subscription downloads, uploaded `uploadDate`, its file 240p (from format
   * 137, last modified at `lmt`, when given).
   */
  async function subscribed(
    u: SignedIn,
    uploadDate = today,
    hours: readonly number[] = HOURS,
    lmt?: string,
  ) {
    const profile = await seededDefault(db());
    const videoId = `arfvid${String(++n).padStart(5, "0")}`;
    const subscriptionId = await insertSubscription(db(), {
      userId: u.userId,
      profileId: profile.id,
      feeds: [],
      sourceId: `UCarf${String(n)}`,
    });
    await db()
      .transaction()
      .execute((tx) =>
        queueDownload(tx, {
          userId: u.userId,
          requestId: null,
          extractor: "youtube",
          videoId,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          title: "Fresh upload",
          profile,
          subscriptionId,
        }),
      );
    await dispatchFor(env().h.ctx, u.userId);
    const info = {
      extractor: "youtube",
      id: videoId,
      upload_date: uploadDate,
      // No lmt: a copy with no fingerprint, compared by its resolution alone.
      ...(lmt === undefined ? { format_id: null, formats: [] } : format137(lmt)),
    };
    await fetchAll(await deps(await downloadScenario([], info), hours));
    const media = await db()
      .selectFrom("media")
      .select(["id"])
      .where("video_id", "=", videoId)
      .executeTakeFirstOrThrow();
    await db()
      .updateTable("media")
      .set({ webpage_url: `https://www.youtube.com/watch?v=${videoId}` })
      .where("id", "=", media.id)
      .execute();
    return { mediaId: media.id, profileId: profile.id, subscriptionId, videoId };
  }

  const checks = async () =>
    (await liveJobs(db(), "probe")).filter((j) => j.name === "refetch-check");

  /**
   * yt-dlp answering the check as the profile would take the video now, at `height` (from format 137,
   * last modified at `lmt`, when given).
   */
  async function answering(height: number, lmt?: string): Promise<Scenario> {
    const info = {
      ...(JSON.parse(await fixture("probe-video.json")) as object),
      height,
      ...(lmt === undefined ? {} : format137(lmt)),
    };
    return {
      steps: [],
      variants: [{ whenArg: "--dump-single-json", steps: [{ stdout: JSON.stringify(info) }] }],
    };
  }

  const events = (mediaId: string) =>
    db()
      .selectFrom("task_events")
      .select(["task", "outcome", "summary", "user_id"])
      .where("media_id", "=", mediaId)
      .orderBy("at")
      .execute();

  /** A check's job for `v`, its video stored `hoursAgo`. */
  const job = (v: Awaited<ReturnType<typeof subscribed>>, u: SignedIn, hoursAgo: number) => ({
    data: {
      mediaId: v.mediaId,
      profileId: v.profileId,
      userId: u.userId,
      subscriptionId: v.subscriptionId,
      since: Date.now() - hoursAgo * HOUR,
    } satisfies RefetchCheckJob,
  });

  /** A fresh video id, as YouTube's are 11 characters. */
  const videoIdOf = () => `arfvid${String(++n).padStart(5, "0")}`;

  return {
    user,
    today,
    deps,
    fetchAll,
    format137,
    subscribed,
    checks,
    answering,
    events,
    job,
    videoIdOf,
  };
}
