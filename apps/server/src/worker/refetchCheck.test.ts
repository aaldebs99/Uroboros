import { fixture, type Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { seedClip } from "../../test/clips.ts";
import { seededDefault } from "../../test/downloads.ts";
import { downloadScenario, fetchJob } from "../../test/fetchJobs.ts";
import { liveJobs } from "../../test/jobs.ts";
import { holdSite } from "../../test/rateLimits.ts";
import { insertSubscription } from "../../test/listings.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { queueDownload } from "../downloads/dispatch.ts";
import { downloadRows } from "../downloads/serialize.ts";
import type { FetchJob, RefetchCheckJob } from "../downloads/queues.ts";
import { activeCooldown } from "../downloads/rateLimits.ts";
import { RequeueError } from "../jobs/errors.ts";
import { markOrphans, sweepRenditions } from "../storage/reaper.ts";
import type { WorkerDeps } from "./deps.ts";
import { createCancelRegistry, fetchProcessor } from "./fetch.ts";
import { refetchCheckKey, refetchCheckProcessor } from "./refetchCheck.ts";

/** A better copy when YouTube finishes processing (docs/automation.md). */

const HOUR = 3_600_000;
const HOURS = [1, 6, 24];
let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db, 10);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const user = (): Promise<SignedIn> => signedIn(t.db, { username: `arf${String(++n)}` });
const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");

/** Deps whose yt-dlp replays `scenario`, asking again `hours` after a download. */
async function deps(scenario: Scenario, hours: readonly number[] = HOURS): Promise<WorkerDeps> {
  return { ...(await h.deps(scenario)), autoRefetchHours: hours };
}

/** Runs every fetch queued now, then forgets its job. */
async function fetchAll(d: WorkerDeps) {
  for (const j of await liveJobs(t.db, "download")) {
    await fetchProcessor(d, createCancelRegistry())(fetchJob(j.data as FetchJob));
    await t.db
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
  const profile = await seededDefault(t.db);
  const videoId = `arfvid${String(++n)}`.padEnd(11, "0");
  const subscriptionId = await insertSubscription(t.db, {
    userId: u.userId,
    profileId: profile.id,
    feeds: [],
    sourceId: `UCarf${String(n)}`,
  });
  await t.db.transaction().execute((tx) =>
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
  const { dispatchFor } = await import("../downloads/dispatch.ts");
  await dispatchFor(h.ctx, u.userId);
  const info = {
    extractor: "youtube",
    id: videoId,
    upload_date: uploadDate,
    // No lmt: a copy with no fingerprint, compared by its resolution alone.
    ...(lmt === undefined ? { format_id: null, formats: [] } : format137(lmt)),
  };
  await fetchAll(await deps(await downloadScenario([], info), hours));
  const media = await t.db
    .selectFrom("media")
    .select(["id"])
    .where("video_id", "=", videoId)
    .executeTakeFirstOrThrow();
  await t.db
    .updateTable("media")
    .set({ webpage_url: `https://www.youtube.com/watch?v=${videoId}` })
    .where("id", "=", media.id)
    .execute();
  return { mediaId: media.id, profileId: profile.id, subscriptionId, videoId };
}

const checks = async () =>
  (await liveJobs(t.db, "probe")).filter((j) => j.name === "refetch-check");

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
  t.db
    .selectFrom("task_events")
    .select(["task", "outcome", "summary", "user_id"])
    .where("media_id", "=", mediaId)
    .orderBy("at")
    .execute();

describe("scheduling", () => {
  it("asks again an hour after a subscription downloads a new YouTube video", async () => {
    await t.db.deleteFrom("jobs").where("queue", "=", "probe").execute();
    const u = await user();
    const v = await subscribed(u);
    const [job] = await checks();
    expect(job?.key).toBe(refetchCheckKey(v.mediaId, v.profileId));
    expect(job?.data).toMatchObject({ mediaId: v.mediaId, userId: u.userId });
    const wait = (job?.runAt.getTime() ?? 0) - Date.now();
    expect(wait).toBeGreaterThan(0.9 * HOUR);
    expect(wait).toBeLessThanOrEqual(HOUR);
  });

  it("asks nothing of a video published long ago, nor when it is off", async () => {
    await t.db.deleteFrom("jobs").where("queue", "=", "probe").execute();
    await subscribed(await user(), "20141110");
    await subscribed(await user(), today, []);
    expect(await checks()).toEqual([]);
  });
});

describe("a check", () => {
  const job = (v: Awaited<ReturnType<typeof subscribed>>, u: SignedIn, hoursAgo: number) => ({
    data: {
      mediaId: v.mediaId,
      profileId: v.profileId,
      userId: u.userId,
      subscriptionId: v.subscriptionId,
      since: Date.now() - hoursAgo * HOUR,
    } satisfies RefetchCheckJob,
  });

  it("waits for its next hour when the copy is still the best there is", async () => {
    const u = await user();
    const v = await subscribed(u);
    const run = refetchCheckProcessor(await deps(await answering(240)))(job(v, u, 1.5));
    const err = await run.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RequeueError);
    // The next round is 6 hours after the download, 4.5 from now.
    expect((err as RequeueError).delayMs).toBeGreaterThan(4.4 * HOUR);
    expect((err as RequeueError).delayMs).toBeLessThanOrEqual(4.5 * HOUR);
    expect(await events(v.mediaId)).toEqual([
      {
        task: "auto_refetch",
        outcome: "nothing",
        summary: "Asked again (1 of 3): still 240p",
        user_id: u.userId,
      },
    ]);
    const queued = await t.db
      .selectFrom("downloads")
      .select("id")
      .where("upgrade_of_rendition_id", "is not", null)
      .where("video_id", "=", v.videoId)
      .execute();
    expect(queued).toEqual([]);
  });

  it("fetches a better copy that replaces the stored one for everyone who plays it", async () => {
    const [u, other] = [await user(), await user()];
    const v = await subscribed(u);
    const old = await t.db
      .selectFrom("library_entries")
      .select("rendition_id")
      .where("user_id", "=", u.userId)
      .where("media_id", "=", v.mediaId)
      .executeTakeFirstOrThrow();
    // Someone else holds the same copy.
    await t.db
      .insertInto("library_entries")
      .values({ user_id: other.userId, media_id: v.mediaId, rendition_id: old.rendition_id })
      .execute();
    // The last round: no next one to wait for.
    await refetchCheckProcessor(await deps(await answering(2160)))(job(v, u, 25));
    const upgrade = await t.db
      .selectFrom("downloads")
      .select(["user_id", "upgrade_of_rendition_id", "subscription_id"])
      .where("video_id", "=", v.videoId)
      .where("upgrade_of_rendition_id", "is not", null)
      .executeTakeFirstOrThrow();
    expect(upgrade).toMatchObject({
      user_id: u.userId,
      upgrade_of_rendition_id: old.rendition_id,
      subscription_id: v.subscriptionId,
    });
    // The upgrade is a version of the owner's entry (no downloading tile of its own), before it
    // lands and after; the subscription's first download is none.
    const owners = await t.db
      .selectFrom("library_entries")
      .select("id")
      .where("user_id", "=", u.userId)
      .where("media_id", "=", v.mediaId)
      .executeTakeFirstOrThrow();
    const versionOf = async () =>
      (await downloadRows(t.db, { userId: u.userId }))
        .filter((d) => d.video_id === v.videoId)
        .map((d) => [d.upgrade_of_rendition_id === null, d.version_of]);
    expect(await versionOf()).toEqual(
      expect.arrayContaining([
        [true, null],
        [false, owners.id],
      ]),
    );
    const info = { extractor: "youtube", id: v.videoId, upload_date: today };
    await t.db.deleteFrom("jobs").where("queue", "=", "probe").execute();
    await fetchAll(await deps(await downloadScenario([], info)));
    expect(await versionOf()).toEqual(
      expect.arrayContaining([
        [true, null],
        [false, owners.id],
      ]),
    );
    // An upgrade asks nothing again of its own: the video's own check goes on.
    expect(await checks()).toEqual([]);
    const now = await t.db
      .selectFrom("library_entries")
      .select(["user_id", "rendition_id"])
      .where("media_id", "=", v.mediaId)
      .execute();
    expect(now).toHaveLength(2);
    expect(now.every((e) => e.rendition_id !== old.rendition_id)).toBe(true);
    expect(new Set(now.map((e) => e.rendition_id)).size).toBe(1);
    // The low copy is nobody's now: the reaper takes it.
    await markOrphans(t.db);
    await sweepRenditions(t.db, -1000);
    const gone = await t.db
      .selectFrom("renditions")
      .select("id")
      .where("id", "=", old.rendition_id)
      .execute();
    expect(gone).toEqual([]);
    expect((await events(v.mediaId)).map((e) => [e.outcome, e.summary])).toEqual([
      ["did_something", "Asked again (3 of 3): 2160p now, fetching it to replace 240p"],
      ["did_something", "Replaced 240p with 240p for 2 entries"],
    ]);
  });

  it("keeps the copy a clip was cut from, and the link sharing it, as a version", async () => {
    const u = await user();
    const v = await subscribed(u);
    const entry = await t.db
      .selectFrom("library_entries")
      .select(["id", "rendition_id"])
      .where("user_id", "=", u.userId)
      .where("media_id", "=", v.mediaId)
      .executeTakeFirstOrThrow();
    const clip = await seedClip(t.db, u.userId, { entryId: entry.id });
    await t.db
      .insertInto("clip_shares")
      .values({
        owner_id: u.userId,
        export_id: clip.exportId,
        entry_id: entry.id,
        mode: "link",
        code: `c-${clip.exportId}`,
      })
      .execute();
    await refetchCheckProcessor(await deps(await answering(2160)))(job(v, u, 25));
    await t.db.deleteFrom("jobs").where("queue", "=", "probe").execute();
    const info = { extractor: "youtube", id: v.videoId, upload_date: today };
    await fetchAll(await deps(await downloadScenario([], info)));
    const now = await t.db
      .selectFrom("library_entries")
      .select("rendition_id")
      .where("id", "=", entry.id)
      .executeTakeFirstOrThrow();
    expect(now.rendition_id).not.toBe(entry.rendition_id);
    await markOrphans(t.db);
    await sweepRenditions(t.db, -1000);
    const kept = await t.db
      .selectFrom("entry_versions")
      .select("rendition_id")
      .where("entry_id", "=", entry.id)
      .execute();
    expect(kept).toEqual([{ rendition_id: entry.rendition_id }]);
    const shared = await t.db
      .selectFrom("clip_shares")
      .innerJoin("exports", "exports.id", "clip_shares.export_id")
      .select("exports.id")
      .where("exports.id", "=", clip.exportId)
      .execute();
    expect(shared).toEqual([{ id: clip.exportId }]);
  });

  it("keeps the stored copy when the better one comes out lower", async () => {
    const u = await user();
    const v = await subscribed(u);
    const old = await t.db
      .selectFrom("library_entries")
      .select("rendition_id")
      .where("user_id", "=", u.userId)
      .where("media_id", "=", v.mediaId)
      .executeTakeFirstOrThrow();
    // Stored at 1080p; the check sees 2160p, but the download that follows gets 240p.
    await t.db
      .updateTable("renditions")
      .set({ height: 1080 })
      .where("id", "=", old.rendition_id)
      .execute();
    await refetchCheckProcessor(await deps(await answering(2160)))(job(v, u, 25));
    await t.db.deleteFrom("jobs").where("queue", "=", "probe").execute();
    const info = { extractor: "youtube", id: v.videoId, upload_date: today };
    await fetchAll(await deps(await downloadScenario([], info)));
    const now = await t.db
      .selectFrom("library_entries")
      .select("rendition_id")
      .where("media_id", "=", v.mediaId)
      .execute();
    expect(now).toEqual([{ rendition_id: old.rendition_id }]);
    expect((await events(v.mediaId)).map((e) => [e.outcome, e.summary])).toEqual([
      ["did_something", "Asked again (3 of 3): 2160p now, fetching it to replace 1080p"],
      ["nothing", "The better copy came out 240p: kept 1080p"],
    ]);
  });

  it("fetches a new encode at the same resolution, and nothing for the same file", async () => {
    const u = await user();
    const v = await subscribed(u, today, HOURS, "1111");
    const upgrades = () =>
      t.db
        .selectFrom("downloads")
        .select("id")
        .where("video_id", "=", v.videoId)
        .where("upgrade_of_rendition_id", "is not", null)
        .execute();
    await refetchCheckProcessor(await deps(await answering(240, "1111")))(job(v, u, 25));
    expect(await upgrades()).toEqual([]);
    await refetchCheckProcessor(await deps(await answering(240, "2222")))(job(v, u, 25));
    expect(await upgrades()).toHaveLength(1);
    expect((await events(v.mediaId)).map((e) => [e.outcome, e.summary])).toEqual([
      ["nothing", "Asked again (3 of 3): still 240p"],
      ["did_something", "Asked again (3 of 3): a new encode now, fetching it to replace 240p"],
    ]);
  });

  it("never trades the stored copy for a lower one", async () => {
    const u = await user();
    const v = await subscribed(u, today, HOURS, "1111");
    // The high formats missing this time, say: 144p in another file.
    await refetchCheckProcessor(await deps(await answering(144, "2222")))(job(v, u, 25));
    const upgrades = await t.db
      .selectFrom("downloads")
      .select("id")
      .where("video_id", "=", v.videoId)
      .where("upgrade_of_rendition_id", "is not", null)
      .execute();
    expect(upgrades).toEqual([]);
    expect((await events(v.mediaId)).map((e) => [e.outcome, e.summary])).toEqual([
      ["nothing", "Asked again (3 of 3): still 240p"],
    ]);
  });

  it("asks nothing while YouTube cools down, and a limit it meets makes it cool down", async () => {
    const u = await user();
    const v = await subscribed(u);
    try {
      await holdSite(t.db, "youtube.com");
      const held = refetchCheckProcessor(await deps(await answering(2160)))(job(v, u, 25));
      await expect(held).rejects.toBeInstanceOf(RequeueError);
      await t.db.deleteFrom("site_cooldowns").execute();
      const limited: Scenario = {
        steps: [],
        variants: [
          {
            whenArg: "--dump-single-json",
            steps: [{ stderr: "ERROR: [youtube] x: HTTP Error 429: Too Many Requests\n" }],
            exitCode: 1,
          },
        ],
      };
      const run = refetchCheckProcessor(await deps(limited))(job(v, u, 25));
      await expect(run).rejects.toBeInstanceOf(RequeueError);
      expect(await activeCooldown(t.db, "youtube.com", "site")).not.toBeNull();
      // Neither is a failed round: it is asked once the site has cooled down.
      expect(await events(v.mediaId)).toEqual([]);
    } finally {
      await t.db.deleteFrom("site_cooldowns").execute();
    }
  });

  it("stops once the video is gone from its owner's library", async () => {
    const u = await user();
    const v = await subscribed(u);
    await t.db
      .deleteFrom("library_entries")
      .where("user_id", "=", u.userId)
      .where("media_id", "=", v.mediaId)
      .execute();
    await refetchCheckProcessor(await deps(await answering(2160)))(job(v, u, 1.5));
    expect(await events(v.mediaId)).toEqual([]);
  });
});
