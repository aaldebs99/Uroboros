import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seededDefault } from "../../test/downloads.ts";
import { downloadScenario } from "../../test/fetchJobs.ts";
import { insertSubscription } from "../../test/listings.ts";
import { dispatchFor, queueDownload } from "../downloads/dispatch.ts";
import { downloadItem } from "../subscriptions/itemDownload.ts";
import { refetchCheckKey } from "./refetchCheck.ts";
import { HOUR, HOURS, refetchKit } from "../../test/refetchChecks.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";

/** A better copy when YouTube finishes processing (docs/automation.md): when its checks start. */

let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db, 10);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const { user, today, deps, fetchAll, subscribed, checks, videoIdOf } = refetchKit(() => ({
  t,
  h,
}));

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

  it("asks again for a subscription's video whose copy someone had stored already", async () => {
    await t.db.deleteFrom("jobs").where("queue", "=", "probe").execute();
    const [first, subscriber] = [await user(), await user()];
    const profile = await seededDefault(t.db);
    const videoId = videoIdOf();
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    // A pasted link stores it: no subscription, so no checks.
    await t.db.transaction().execute((tx) =>
      queueDownload(tx, {
        userId: first.userId,
        requestId: null,
        extractor: "youtube",
        videoId,
        url,
        title: "Fresh upload",
        profile,
      }),
    );
    await dispatchFor(h.ctx, first.userId);
    const info = { extractor: "youtube", id: videoId, upload_date: today };
    await fetchAll(await deps(await downloadScenario([], info)));
    expect(await checks()).toEqual([]);
    // A subscription then takes the stored copy, fetching nothing.
    const sub = await insertSubscription(t.db, {
      userId: subscriber.userId,
      profileId: profile.id,
      feeds: [],
      sourceId: `UCarf-${videoId}`,
    });
    await t.db
      .insertInto("subscription_items")
      .values({
        subscription_id: sub,
        extractor: "youtube",
        video_id: videoId,
        url,
        outcome: "filtered",
      })
      .execute();
    await downloadItem({ ...h.ctx, autoRefetchHours: HOURS }, subscriber.userId, sub, {
      extractor: "youtube",
      videoId,
    });
    const [job] = await checks();
    expect(job?.data).toMatchObject({ userId: subscriber.userId, subscriptionId: sub });
  });

  it("asks nothing of a video published long ago, nor when it is off", async () => {
    await t.db.deleteFrom("jobs").where("queue", "=", "probe").execute();
    await subscribed(await user(), "20141110");
    await subscribed(await user(), today, []);
    expect(await checks()).toEqual([]);
  });
});
