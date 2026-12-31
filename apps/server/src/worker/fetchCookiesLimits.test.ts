import type { Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cookieFetches, downloadOf, FETCH_SITE, WALL } from "../../test/cookies.ts";
import { queuedFetch } from "../../test/fetchJobs.ts";
import { liveJobs } from "../../test/jobs.ts";
import { holdSite, loggedLimits } from "../../test/rateLimits.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { dispatchFor } from "../downloads/dispatch.ts";
import { RequeueError } from "../jobs/errors.ts";

const SITE = FETCH_SITE;

let testDb: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let f: ReturnType<typeof cookieFetches>;

beforeAll(async () => {
  testDb = await TestDb.create();
  h = await workerHarness(testDb.db, 3);
  f = cookieFetches(testDb.db, h);
});
afterAll(async () => {
  await h.close();
  await testDb.close();
});

const LIMITED: Scenario = {
  steps: [{ stderr: "ERROR: [x] 1: HTTP Error 429: Too Many Requests\n" }],
  exitCode: 1,
};

const cooldown = () =>
  testDb.db
    .selectFrom("site_cooldowns")
    .select(["until", "strikes"])
    .where("site", "=", SITE)
    .executeTakeFirst();
const endCooldown = () => testDb.db.deleteFrom("site_cooldowns").where("site", "=", SITE).execute();

describe("cookies and a rate limit", () => {
  it("runs at once while the site cools down, and leaves its cooldown as it is", async () => {
    const u = await f.person();
    await queuedFetch(testDb.db, "ck-wait", [u]);
    await dispatchFor(h.ctx, u.userId);
    const shared = (await downloadOf(testDb.db, u.userId, "ck-wait")).fetch_key;
    await holdSite(testDb.db, SITE, "site", 3_600_000);
    const waits = await f.runFetch(u, "ck-wait", WALL);
    expect(waits.error).toBeInstanceOf(RequeueError);
    const before = await cooldown();
    await f.yes(u, "ck-wait");
    // Its own fetch, not the shared one that waits, which nobody wants now.
    const keys = (await liveJobs(testDb.db, "download")).map((j) => j.key);
    expect(keys).toContain((await downloadOf(testDb.db, u.userId, "ck-wait")).fetch_key);
    expect(keys).not.toContain(shared);
    expect((await f.runFetch(u, "ck-wait", await f.seen())).error).toBeNull();
    expect(await downloadOf(testDb.db, u.userId, "ck-wait")).toMatchObject({ state: "done" });
    expect(await cooldown()).toEqual(before);
    await endCooldown();
  });

  it("goes back to waiting without them when the account is limited too", async () => {
    const u = await f.person();
    await queuedFetch(testDb.db, "ck-both", [u]);
    await holdSite(testDb.db, SITE, "site", 3_600_000);
    await f.runFetch(u, "ck-both", WALL);
    const waiting = await downloadOf(testDb.db, u.userId, "ck-both");
    const [before, logged] = [await cooldown(), await loggedLimits(testDb.db, SITE)];
    await f.yes(u, "ck-both");
    expect((await f.runFetch(u, "ck-both", LIMITED)).error).toBeNull();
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
    const u = await f.person();
    await f.failed(u, "ck-account");
    await f.yes(u, "ck-account");
    expect((await f.runFetch(u, "ck-account", LIMITED)).error).toBeNull();
    expect(await downloadOf(testDb.db, u.userId, "ck-account")).toMatchObject({
      state: "failed",
      error_kind: "rate_limited",
      cookies_offered_at: null,
    });
    expect(await cooldown()).toBeUndefined();
  });

  it("goes one at a time, beside the downloads that wait", async () => {
    const u = await f.person();
    await holdSite(testDb.db, SITE, "site", 3_600_000);
    const videos = ["ck-l1", "ck-l2", "ck-l3", "ck-l4", "ck-l5"];
    for (const v of videos) await queuedFetch(testDb.db, v, [u]);
    await dispatchFor(h.ctx, u.userId);
    for (const v of videos.slice(0, 3)) await f.runFetch(u, v, WALL);
    await f.yes(u, "ck-l1");
    await f.yes(u, "ck-l2");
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
    await f.runFetch(u, "ck-l1", await f.seen());
    expect((await downloadOf(testDb.db, u.userId, "ck-l2")).dispatched_at).not.toBeNull();
    await endCooldown();
  });
});
