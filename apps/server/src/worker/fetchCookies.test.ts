import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import {
  COOKIES_KEY,
  cookiesText,
  downloadOf,
  haveCookies,
  jobOf,
  MARKER,
} from "../../test/cookies.ts";
import { seededDefault } from "../../test/downloads.ts";
import { downloadScenario, fetchJob, queuedFetch } from "../../test/fetchJobs.ts";
import { liveJobs } from "../../test/jobs.ts";
import { holdSite, loggedLimits } from "../../test/rateLimits.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { dispatchFor, queueDownload, retryDownload } from "../downloads/dispatch.ts";
import { downloadRows, toDownloads } from "../downloads/serialize.ts";
import { useCookies } from "../downloads/withCookies.ts";
import { RequeueError } from "../jobs/errors.ts";
import { saveLogin } from "../siteLogins/store.ts";
import { createCancelRegistry, fetchProcessor } from "./fetch.ts";

// queuedFetch's links are all http://127.0.0.1:18765/<video>.mp4.
const SITE = "127.0.0.1";
const WALL: Scenario = {
  steps: [{ stderr: "ERROR: [x] 1: This video is only available for registered users\n" }],
  exitCode: 1,
};
const LIMITED: Scenario = {
  steps: [{ stderr: "ERROR: [x] 1: HTTP Error 429: Too Many Requests\n" }],
  exitCode: 1,
};

let testDb: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let n = 0;

beforeAll(async () => {
  testDb = await TestDb.create();
  h = await workerHarness(testDb.db, 3);
});
afterAll(async () => {
  await h.close();
  await testDb.close();
});

const person = async (cookies = true): Promise<SignedIn> => {
  const u = await signedIn(testDb.db, { username: `fc${String(++n)}` });
  if (cookies) await haveCookies(testDb.db, u.userId, SITE);
  return u;
};

/** Runs the download's fetch as it stands, answered by `scenario`; its yt-dlp's arguments. */
async function runFetch(u: SignedIn, video: string, scenario: Scenario, attemptsMade = 0) {
  const base = await h.deps(scenario);
  const deps = { ...base, ytdlp: { ...base.ytdlp, secretsKey: COOKIES_KEY } };
  const job = fetchJob(await jobOf(testDb.db, u.userId, video), attemptsMade);
  const error = await fetchProcessor(
    deps,
    createCancelRegistry(),
  )(job).then(
    () => null,
    (err: unknown) => err,
  );
  return { error, argvs: await h.lastArgvs() };
}

const seen = () => downloadScenario([{ copyArgFile: "--cookies", as: "seen" }]);
const yes = async (u: SignedIn, video: string) =>
  useCookies(h.ctx, COOKIES_KEY, u.userId, {
    kind: "download",
    id: (await downloadOf(testDb.db, u.userId, video)).id,
  });
/** A download of `video` that failed at a login wall. */
async function failed(u: SignedIn, video: string) {
  await queuedFetch(testDb.db, video, [u]);
  await runFetch(u, video, WALL);
  expect(await downloadOf(testDb.db, u.userId, video)).toMatchObject({
    state: "failed",
    error_kind: "login_required",
  });
}
const lastUsed = async (u: SignedIn) =>
  (
    await testDb.db
      .selectFrom("site_cookies")
      .select("last_used_at")
      .where("user_id", "=", u.userId)
      .executeTakeFirstOrThrow()
  ).last_used_at;
const cooldown = () =>
  testDb.db
    .selectFrom("site_cooldowns")
    .select(["until", "strikes"])
    .where("site", "=", SITE)
    .executeTakeFirst();
const endCooldown = () => testDb.db.deleteFrom("site_cooldowns").where("site", "=", SITE).execute();

describe("a fetch and saved cookies", () => {
  it("never has them unless their owner said yes, whatever it fails with", async () => {
    const u = await person();
    await queuedFetch(testDb.db, "ck-never", [u]);
    const wall = await runFetch(u, "ck-never", WALL);
    expect(wall.argvs.flat()).not.toContain("--cookies");
    await retryDownload(
      h.ctx,
      { userId: u.userId, role: "member", via: "session" },
      (await downloadOf(testDb.db, u.userId, "ck-never")).id,
    );
    const again = await runFetch(u, "ck-never", await seen());
    expect(again.argvs.flat()).not.toContain("--cookies");
    expect(await downloadOf(testDb.db, u.userId, "ck-never")).toMatchObject({ state: "done" });
    expect(await lastUsed(u)).toBeNull();
  });

  it("has them once its owner says yes, for that download alone", async () => {
    const u = await person();
    await failed(u, "ck-yes");
    await failed(u, "ck-other");
    await yes(u, "ck-yes");
    const { error } = await runFetch(u, "ck-yes", await seen());
    expect(error).toBeNull();
    expect(await h.lastCopied("seen")).toBe(cookiesText(SITE));
    expect(await downloadOf(testDb.db, u.userId, "ck-yes")).toMatchObject({ state: "done" });
    expect(await lastUsed(u)).not.toBeNull();
    // The other is as it was, and its Retry has none.
    const other = await downloadOf(testDb.db, u.userId, "ck-other");
    expect(other).toMatchObject({ state: "failed", cookies_ok_at: null });
    await retryDownload(h.ctx, { userId: u.userId, role: "member", via: "session" }, other.id);
    expect((await runFetch(u, "ck-other", await seen())).argvs.flat()).not.toContain("--cookies");
  });

  it("leaves no trace of them in the store, the scratch or the database", async () => {
    const u = await person();
    await failed(u, "ck-trace");
    await yes(u, "ck-trace");
    const cookies = `SID=${MARKER}; Domain=.${SITE}`;
    await runFetch(
      u,
      "ck-trace",
      await downloadScenario([{ stderr: `WARNING: the site was sent ${MARKER}\n` }], {
        cookies,
        formats: [{ format_id: "0", url: "http://127.0.0.1:18765/clip.mp4", cookies }],
      }),
    );
    for (const root of [h.root, h.workDir]) {
      for (const f of await readdir(root, { recursive: true, withFileTypes: true })) {
        if (!f.isFile()) continue;
        expect(await readFile(join(f.parentPath, f.name), "utf8")).not.toContain(MARKER);
      }
    }
    await failed(u, "ck-trace-2");
    await yes(u, "ck-trace-2");
    await runFetch(u, "ck-trace-2", {
      steps: [{ stderr: `ERROR: [x] 1: Private video, asked with ${MARKER}\n` }],
      exitCode: 1,
    });
    const row = await downloadOf(testDb.db, u.userId, "ck-trace-2");
    expect(row).toMatchObject({ state: "failed", error_kind: "private" });
    expect(JSON.stringify(row)).not.toContain(MARKER);
  });

  it("ends the yes when it fails: Retry goes without them", async () => {
    const u = await person();
    await failed(u, "ck-ends");
    const before = await downloadOf(testDb.db, u.userId, "ck-ends");
    await yes(u, "ck-ends");
    await runFetch(u, "ck-ends", WALL);
    expect((await downloadOf(testDb.db, u.userId, "ck-ends")).state).toBe("failed");
    const shown = async () => {
      const rows = await downloadRows(testDb.db, { userId: u.userId, ids: [before.id] });
      return (await toDownloads(h.ctx, rows))[0]?.withCookies;
    };
    expect(await shown()).toBe(true);
    await retryDownload(h.ctx, { userId: u.userId, role: "member", via: "session" }, before.id);
    const row = await downloadOf(testDb.db, u.userId, "ck-ends");
    expect(row).toMatchObject({
      fetch_key: before.fetch_key,
      profile_revision: before.profile_revision,
      cookies_ok_at: null,
    });
    expect(await shown()).toBe(false);
    expect((await runFetch(u, "ck-ends", await seen())).argvs.flat()).not.toContain("--cookies");
  });

  it("tries again with them after a dropped connection, and not after a failure it can't name", async () => {
    const u = await person();
    await failed(u, "ck-net");
    await yes(u, "ck-net");
    const dropped: Scenario = {
      steps: [{ stderr: "ERROR: Unable to download webpage: Connection reset by peer\n" }],
      exitCode: 1,
    };
    await runFetch(u, "ck-net", dropped);
    expect((await downloadOf(testDb.db, u.userId, "ck-net")).state).toBe("running");
    expect((await runFetch(u, "ck-net", await seen(), 1)).argvs.flat()).toContain("--cookies");
    await failed(u, "ck-unknown");
    await yes(u, "ck-unknown");
    await runFetch(u, "ck-unknown", { steps: [{ stderr: "ERROR: odd\n" }], exitCode: 1 });
    expect((await downloadOf(testDb.db, u.userId, "ck-unknown")).state).toBe("failed");
  });

  it("takes them in place of the person's saved logins", async () => {
    const u = await person();
    await saveLogin(testDb.db, COOKIES_KEY, u.userId, "vimeo", { username: "a", password: "pw12" });
    await failed(u, "ck-logins");
    expect((await h.lastArgvs()).flat()).toContain("--netrc");
    await yes(u, "ck-logins");
    expect((await runFetch(u, "ck-logins", await seen())).argvs.flat()).not.toContain("--netrc");
  });

  it("keeps the file its own: nobody else waiting, or asking later, is given it", async () => {
    const [mine, theirs] = [await person(), await person(false)];
    await queuedFetch(testDb.db, "ck-own", [mine, theirs]);
    await runFetch(mine, "ck-own", WALL);
    await yes(mine, "ck-own");
    await runFetch(mine, "ck-own", await seen());
    expect(await downloadOf(testDb.db, mine.userId, "ck-own")).toMatchObject({ state: "done" });
    expect(await downloadOf(testDb.db, theirs.userId, "ck-own")).toMatchObject({ state: "failed" });
    const profile = await seededDefault(testDb.db);
    const pick = (u: SignedIn) =>
      testDb.db.transaction().execute((tx) =>
        queueDownload(tx, {
          userId: u.userId,
          requestId: null,
          extractor: "generic",
          videoId: "ck-own",
          url: "http://127.0.0.1:18765/ck-own.mp4",
          title: "ck-own",
          profile,
        }),
      );
    // Picked again: whoever has it has it, and anyone else's own fetch asks the site.
    expect(await pick(mine)).toMatchObject({ outcome: "skipped" });
    expect(await pick(theirs)).toMatchObject({ outcome: "queued" });
    const { argvs } = await runFetch(theirs, "ck-own", WALL);
    expect(argvs).toHaveLength(1);
    expect(await downloadOf(testDb.db, theirs.userId, "ck-own")).toMatchObject({ state: "failed" });
  });

  it("takes the copy everyone has when there is one by then, and asks the site nothing", async () => {
    const [mine, theirs] = [await person(), await person(false)];
    await failed(mine, "ck-stored");
    await queuedFetch(testDb.db, "ck-stored", [theirs]);
    await runFetch(theirs, "ck-stored", await downloadScenario());
    await yes(mine, "ck-stored");
    expect((await runFetch(mine, "ck-stored", WALL)).argvs).toEqual([]);
    expect(await downloadOf(testDb.db, mine.userId, "ck-stored")).toMatchObject({ state: "done" });
    expect(await lastUsed(mine)).toBeNull();
  });
});

describe("cookies and a rate limit", () => {
  it("runs at once while the site cools down, and leaves its cooldown as it is", async () => {
    const u = await person();
    await queuedFetch(testDb.db, "ck-wait", [u]);
    await dispatchFor(h.ctx, u.userId);
    const shared = (await downloadOf(testDb.db, u.userId, "ck-wait")).fetch_key;
    await holdSite(testDb.db, SITE, "site", 3_600_000);
    const waits = await runFetch(u, "ck-wait", WALL);
    expect(waits.error).toBeInstanceOf(RequeueError);
    const before = await cooldown();
    await yes(u, "ck-wait");
    // Its own fetch, not the shared one that waits, which nobody wants now.
    const keys = (await liveJobs(testDb.db, "download")).map((j) => j.key);
    expect(keys).toContain((await downloadOf(testDb.db, u.userId, "ck-wait")).fetch_key);
    expect(keys).not.toContain(shared);
    expect((await runFetch(u, "ck-wait", await seen())).error).toBeNull();
    expect(await downloadOf(testDb.db, u.userId, "ck-wait")).toMatchObject({ state: "done" });
    expect(await cooldown()).toEqual(before);
    await endCooldown();
  });

  it("goes back to waiting without them when the account is limited too", async () => {
    const u = await person();
    await queuedFetch(testDb.db, "ck-both", [u]);
    await holdSite(testDb.db, SITE, "site", 3_600_000);
    await runFetch(u, "ck-both", WALL);
    const waiting = await downloadOf(testDb.db, u.userId, "ck-both");
    const [before, logged] = [await cooldown(), await loggedLimits(testDb.db, SITE)];
    await yes(u, "ck-both");
    expect((await runFetch(u, "ck-both", LIMITED)).error).toBeNull();
    const after = await downloadOf(testDb.db, u.userId, "ck-both");
    expect(after).toMatchObject({
      state: "queued",
      error_kind: "rate_limited",
      fetch_key: waiting.fetch_key,
      cookies_ok_at: null,
      // Not asked again by itself.
      cookies_offered_at: null,
    });
    expect(after.retry_at).not.toBeNull();
    expect((await liveJobs(testDb.db, "download")).map((j) => j.key)).toContain(waiting.fetch_key);
    expect(await cooldown()).toEqual(before);
    expect(await loggedLimits(testDb.db, SITE)).toEqual(logged);
    await endCooldown();
  });

  it("fails when only the account is limited, and starts no cooldown for everyone", async () => {
    const u = await person();
    await failed(u, "ck-account");
    await yes(u, "ck-account");
    expect((await runFetch(u, "ck-account", LIMITED)).error).toBeNull();
    expect(await downloadOf(testDb.db, u.userId, "ck-account")).toMatchObject({
      state: "failed",
      error_kind: "rate_limited",
      cookies_offered_at: null,
    });
    expect(await cooldown()).toBeUndefined();
  });

  it("goes one at a time, beside the downloads that wait", async () => {
    const u = await person();
    await holdSite(testDb.db, SITE, "site", 3_600_000);
    const videos = ["ck-l1", "ck-l2", "ck-l3", "ck-l4", "ck-l5"];
    for (const v of videos) await queuedFetch(testDb.db, v, [u]);
    await dispatchFor(h.ctx, u.userId);
    for (const v of videos.slice(0, 3)) await runFetch(u, v, WALL);
    await yes(u, "ck-l1");
    await yes(u, "ck-l2");
    const rows = await testDb.db
      .selectFrom("downloads")
      .select(["video_id", "dispatched_at", "cookies_ok_at"])
      .where("user_id", "=", u.userId)
      .execute();
    const dispatched = (withThem: boolean) =>
      rows
        .filter((r) => (r.cookies_ok_at !== null) === withThem && r.dispatched_at !== null)
        .map((r) => r.video_id)
        .sort();
    expect(dispatched(true)).toEqual(["ck-l1"]);
    // Their places went to the next ones waiting.
    expect(dispatched(false)).toEqual(["ck-l3", "ck-l4", "ck-l5"]);
    await runFetch(u, "ck-l1", await seen());
    expect((await downloadOf(testDb.db, u.userId, "ck-l2")).dispatched_at).not.toBeNull();
    await endCooldown();
  });
});
