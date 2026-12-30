import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fixture, type Scenario, type Step } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { busFor, nextMessage } from "../../test/bus.ts";
import { eventually } from "../../test/eventually.ts";
import { downloadScenario, fetchJob, queuedFetch } from "../../test/fetchJobs.ts";
import { listedNotices, turnOff } from "../../test/notices.ts";
import { queuedPushes } from "../../test/rateLimits.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { ApiError } from "../api/errors.ts";
import { cancelDownload, retryDownload, type DownloadContext } from "../downloads/dispatch.ts";
import { saveProgress } from "../downloads/events.ts";
import type { FetchJob } from "../downloads/queues.ts";
import { stopRecording } from "../downloads/live.ts";
import { RequeueError } from "../jobs/errors.ts";
import { createCancelRegistry, fetchProcessor } from "./fetch.ts";
import { END_CHECK_EVERY_MS, endCheckJobId, endCheckProcessor } from "./fetchLive.ts";

/**
 * A fetch of a live broadcast (docs/downloads.md "Live links"): recorded until it ends or is
 * stopped, keeping what it has; its last failure while the broadcast is on holds its downloads
 * until it ends, then they fetch its VOD.
 */

let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let ann: SignedIn;

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db);
  ann = await signedIn(t.db, { username: "liveann" });
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const LIVE: Step = { stdout: `[uroboros]\tsize\t"clip"\tNA\t"is_live"\n` };

const rowsOf = (videoId: string) =>
  t.db
    .selectFrom("downloads")
    .select(["state", "dispatched_at", "end_wait_since", "error_kind", "rendition_id"])
    .where("video_id", "=", videoId)
    .execute();

const member = { userId: "", role: "member" as const, via: "session" as const };

describe("a live recording", () => {
  /**
   * Records `videoId` for its waiters until stopped, as Stop on the Downloads page does; the
   * recording's details, asked again once it stops, are `details` (by default, none: the site
   * fails to say).
   */
  async function recordAndStop(
    data: FetchJob,
    details: { steps: Step[]; exitCode?: number } = { steps: [], exitCode: 1 },
  ): Promise<void> {
    // yt-dlp, interrupted, finishes the file it has: the clip's whole download.
    const finished = await downloadScenario();
    const scenario: Scenario = {
      steps: [LIVE, { writeFile: "clip.mp4.part", content: "so far" }, { hang: true }],
      onSigint: { steps: finished.steps },
      variants: [{ whenArg: "--skip-download", ...details }],
    };
    const cancels = createCancelRegistry();
    const running = fetchProcessor(await h.deps(scenario), cancels)(fetchJob(data));
    // Once yt-dlp has said its pick is live, and is writing (its run's folder has the part).
    await eventually(async () => {
      const runs = await readdir(h.workDir);
      const files = await Promise.all(
        runs.map((d) => readdir(join(h.workDir, d)).catch(() => [] as string[])),
      );
      expect(files.flat()).toContain("clip.mp4.part");
    });
    cancels.stop(data.fetchKey);
    await running;
  }

  const entriesOf = (videoId: string) =>
    t.db
      .selectFrom("library_entries as e")
      .innerJoin("renditions as r", "r.id", "e.rendition_id")
      .innerJoin("media as m", "m.id", "e.media_id")
      .select(["e.id", "e.rendition_id", "r.profile_revision"])
      .where("m.video_id", "=", videoId)
      .where("e.user_id", "=", ann.userId)
      .execute();

  it("stops when asked and files what it has, as if the broadcast had ended", async () => {
    const data = await queuedFetch(t.db, "live-stop", [ann]);
    await recordAndStop(data);
    const [row] = await rowsOf("live-stop");
    expect(row?.state).toBe("done");
    expect(row?.rendition_id).not.toBeNull();
  });

  const mediaOf = (videoId: string) =>
    t.db
      .selectFrom("media")
      .select(["title", "duration", "chapters", "thumbnail_bytes", "info_bytes"])
      .where("video_id", "=", videoId)
      .executeTakeFirstOrThrow();

  it("files it from its details asked again once it stops, at its file's length", async () => {
    const data = await queuedFetch(t.db, "live-details", [ann]);
    // The site's answer now: the broadcast as it stands, longer than the 3 s file, with a thumbnail.
    const asked = JSON.stringify({
      ...(JSON.parse(await fixture("info-clip.json")) as object),
      title: "Golf, then Hunt",
      duration: 40,
      live_status: "is_live",
      chapters: [
        { start_time: 0, end_time: 2, title: "Golf" },
        { start_time: 2, end_time: 30, title: "Hunt" },
        { start_time: 30, end_time: 40, title: "Chat" },
      ],
    });
    await recordAndStop(data, {
      steps: [
        { writeFile: "clip.info.json", content: asked },
        { writeFile: "clip.jpg", content: "the broadcast's thumbnail" },
      ],
    });
    expect(await mediaOf("live-details")).toEqual({
      title: "Golf, then Hunt",
      // ffprobe's length of the file (ffprobe-clip.json), not the site's 40 s.
      duration: 3,
      chapters: [
        { start: 0, end: 2, title: "Golf" },
        { start: 2, end: 3, title: "Hunt" },
      ],
      // BIGINT columns, read as text.
      thumbnail_bytes: String("the broadcast's thumbnail".length),
      info_bytes: String(Buffer.byteLength(asked)),
    });
    // The second start of yt-dlp asked for the details alone, with the thumbnail.
    expect((await h.lastArgvs())[1]).toEqual(
      expect.arrayContaining(["--skip-download", "--write-info-json", "--write-thumbnail"]),
    );
  });

  it("files it with the details it began with when its site can't say, at its file's length", async () => {
    const data = await queuedFetch(t.db, "live-own", [ann]);
    await recordAndStop(data, {
      steps: [{ stderr: "ERROR: [twitch:vod] v1: Unable to download JSON metadata\n" }],
      exitCode: 1,
    });
    const [row] = await rowsOf("live-own");
    expect(row?.state).toBe("done");
    expect(await mediaOf("live-own")).toMatchObject({
      title: "clip",
      duration: 3,
      chapters: [],
      // The clip's own thumbnail, "jpeg" (downloadScenario).
      thumbnail_bytes: "4",
    });
  });

  it("files it with its own details when the site answers for another video", async () => {
    const data = await queuedFetch(t.db, "live-other", [ann]);
    // Asked again, the link names another video now (a channel live with a new broadcast, say).
    const other = JSON.stringify({
      ...(JSON.parse(await fixture("info-clip.json")) as object),
      id: "another-broadcast",
      title: "The next broadcast",
    });
    await recordAndStop(data, {
      steps: [
        { writeFile: "next.info.json", content: other },
        { writeFile: "next.jpg", content: "the next broadcast's thumbnail" },
      ],
    });
    expect(await mediaOf("live-other")).toMatchObject({
      title: "clip",
      duration: 3,
      // The clip's own thumbnail, "jpeg" (downloadScenario).
      thumbnail_bytes: "4",
    });
  });

  it("keeps a stopped recording apart from the VOD: a later download records it anew", async () => {
    const first = await queuedFetch(t.db, "live-again", [ann]);
    await recordAndStop(first);
    const [stopped] = await entriesOf("live-again");
    // Asked again (Download VOD, or a retry): not already had, but queued and fetched.
    const again = await queuedFetch(t.db, "live-again", [ann]);
    const queued = await t.db
      .selectFrom("downloads")
      .select(["id", "state"])
      .where("fetch_key", "=", again.fetchKey)
      .where("state", "=", "queued")
      .execute();
    expect(queued).toHaveLength(1);
    await fetchProcessor(
      await h.deps(await downloadScenario()),
      createCancelRegistry(),
    )(fetchJob(again));
    // The whole broadcast takes the stopped copy's place in the person's library: one entry, the
    // same one (its tags and progress kept), now the whole broadcast.
    const entries = await entriesOf("live-again");
    expect(entries).toHaveLength(1);
    expect(entries[0]?.id).toBe(stopped?.id);
    expect(entries[0]?.profile_revision).toBe(again.revision);
    expect(stopped?.profile_revision).not.toBe(again.revision);
  });

  it("keeps one entry for a person who stopped it twice, then had it whole", async () => {
    await recordAndStop(await queuedFetch(t.db, "live-twice", [ann]));
    const [first] = await entriesOf("live-twice");
    await recordAndStop(await queuedFetch(t.db, "live-twice", [ann]));
    expect((await entriesOf("live-twice")).map((e) => e.id)).toEqual([first?.id]);
    const whole = await queuedFetch(t.db, "live-twice", [ann]);
    await fetchProcessor(
      await h.deps(await downloadScenario()),
      createCancelRegistry(),
    )(fetchJob(whole));
    const entries = await entriesOf("live-twice");
    expect(entries.map((e) => [e.id, e.profile_revision])).toEqual([[first?.id, whole.revision]]);
  });

  it("holds its downloads for the broadcast's end at its last failure, telling each owner", async () => {
    const data = await queuedFetch(t.db, "live-fail", [ann]);
    const scenario: Scenario = {
      steps: [LIVE, { stderr: "ERROR: [twitch:vod] v1: fragment 3 not found\n" }],
      exitCode: 1,
    };
    // The last of its three attempts.
    await fetchProcessor(await h.deps(scenario), createCancelRegistry())(fetchJob(data, 2));
    const [row] = await rowsOf("live-fail");
    expect(row).toMatchObject({ state: "queued", dispatched_at: null });
    expect(row?.end_wait_since).not.toBeNull();
    const check = await h.queues.probe.get(endCheckJobId(data.fetchKey));
    expect(check?.data).toEqual({ fetchKey: data.fetchKey, url: data.url });
    expect((await listedNotices(t.db, ann.userId)).map((n) => n.title)).toContain(
      "Recording stopped",
    );
  });

  it("tells nothing of it to an owner who turned recordings off", async () => {
    const quiet = await signedIn(t.db, { username: "live-quiet" });
    await turnOff(t.db, quiet.userId, { bell: ["recordings"], push: ["recordings"] });
    const data = await queuedFetch(t.db, "live-fail-quiet", [quiet]);
    const scenario: Scenario = {
      steps: [LIVE, { stderr: "ERROR: [twitch:vod] v1: fragment 3 not found\n" }],
      exitCode: 1,
    };
    await fetchProcessor(await h.deps(scenario), createCancelRegistry())(fetchJob(data, 2));
    expect((await rowsOf("live-fail-quiet"))[0]?.end_wait_since).not.toBeNull();
    expect(await listedNotices(t.db, quiet.userId)).toEqual([]);
    expect(await queuedPushes(t.db, quiet.userId)).toEqual([]);
  });

  it("fails as any fetch does when it wasn't live", async () => {
    const data = await queuedFetch(t.db, "not-live-fail", [ann]);
    const scenario: Scenario = {
      steps: [{ stderr: "ERROR: fragment 3 not found\n" }],
      exitCode: 1,
    };
    const run = fetchProcessor(await h.deps(scenario), createCancelRegistry())(fetchJob(data, 2));
    await expect(run).rejects.toThrow();
    expect(await rowsOf("not-live-fail")).toMatchObject([
      { state: "failed", end_wait_since: null },
    ]);
  });
});

describe("a download held for its broadcast's end", () => {
  async function held(videoId: string, since = new Date()) {
    const data = await queuedFetch(t.db, videoId, [ann]);
    await t.db
      .updateTable("downloads")
      .set({ state: "queued", dispatched_at: null, end_wait_since: since })
      .where("fetch_key", "=", data.fetchKey)
      .execute();
    return data;
  }

  async function check(data: { fetchKey: string; url: string }, scenario: Scenario) {
    const job = { data: { fetchKey: data.fetchKey, url: data.url } };
    return endCheckProcessor(await h.deps(scenario))(job).then(
      () => null,
      (err: unknown) => err,
    );
  }

  const answer = async (live: string) =>
    JSON.stringify({
      ...(JSON.parse(await fixture("probe-video.json")) as object),
      live_status: live,
    });

  it("looks again later while the broadcast is on", async () => {
    const data = await held("held-on");
    const thrown = await check(data, { steps: [{ stdout: await answer("is_live") }] });
    expect(thrown).toBeInstanceOf(RequeueError);
    expect((thrown as RequeueError).delayMs).toBe(END_CHECK_EVERY_MS);
    expect((await rowsOf("held-on"))[0]?.dispatched_at).toBeNull();
  });

  it("goes ahead once the broadcast is over, a new fetch fetching its VOD", async () => {
    const data = await held("held-over");
    expect(await check(data, { steps: [{ stdout: await answer("was_live") }] })).toBeNull();
    const [row] = await rowsOf("held-over");
    expect(row?.end_wait_since).toBeNull();
    expect(row?.dispatched_at).not.toBeNull();
    expect(await h.queues.download.get(data.fetchKey)).toBeDefined();
  });

  it("cancelled and retried, is fetched anew rather than held on", async () => {
    const data = await held("held-retry");
    const row = await t.db
      .selectFrom("downloads")
      .select("id")
      .where("fetch_key", "=", data.fetchKey)
      .executeTakeFirstOrThrow();
    const who = { ...member, userId: ann.userId };
    await cancelDownload(h.ctx, who, row.id);
    await retryDownload(h.ctx, who, row.id);
    const [after] = await rowsOf("held-retry");
    expect(after?.end_wait_since).toBeNull();
    expect(after?.dispatched_at).not.toBeNull();
  });

  it("goes ahead after two days, however the broadcast is", async () => {
    const data = await held("held-long", new Date(Date.now() - 49 * 60 * 60 * 1000));
    expect(await check(data, { steps: [{ stdout: await answer("is_live") }] })).toBeNull();
    expect((await rowsOf("held-long"))[0]?.end_wait_since).toBeNull();
  });
});

describe("stopping a recording", () => {
  it("asks the replica recording it to stop, keeping what it has", async () => {
    const data = await queuedFetch(t.db, "stop-me", [ann]);
    const row = await t.db
      .selectFrom("downloads")
      .select("id")
      .where("fetch_key", "=", data.fetchKey)
      .executeTakeFirstOrThrow();
    const ctx: DownloadContext = h.ctx;
    const who = { ...member, userId: ann.userId };
    // Not running, or running without recording: nothing to stop.
    await expect(stopRecording(ctx, who, row.id)).rejects.toBeInstanceOf(ApiError);
    await t.db
      .updateTable("downloads")
      .set({ state: "running" })
      .where("id", "=", row.id)
      .execute();
    await expect(stopRecording(ctx, who, row.id)).rejects.toBeInstanceOf(ApiError);
    await saveProgress(t.db, data.fetchKey, {
      phase: "recording",
      percent: null,
      downloadedBytes: 100,
      totalBytes: null,
      speed: null,
      eta: null,
    });
    const bus = await busFor(t.db);
    try {
      await bus.ready;
      const message = nextMessage(bus, "uroboros_cancel");
      await stopRecording(ctx, who, row.id);
      expect(JSON.parse(await message)).toEqual({ fetchKey: data.fetchKey, keep: true });
    } finally {
      await bus.close();
    }
  });
});
