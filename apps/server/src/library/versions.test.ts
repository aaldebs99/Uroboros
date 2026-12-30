import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SignedIn } from "../../test/auth.ts";
import { busFor } from "../../test/bus.ts";
import { liveJobs } from "../../test/jobs.ts";
import { holdSite } from "../../test/rateLimits.ts";
import { TestDb } from "../../test/testDb.ts";
import { versionsKit } from "../../test/versions.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { queueDownload } from "../downloads/dispatch.ts";
import { getProfile } from "../downloads/profiles.ts";
import type { RefetchJob } from "../downloads/queues.ts";
import { RequeueError } from "../jobs/errors.ts";
import { refetchEntryProcessor } from "../worker/refetchEntry.ts";
import { requestRefetch } from "./refetch.ts";
import { setVersion } from "./versions.ts";

/** Versions (docs/library.md "Versions"): Refetch, and what it fetches or leaves be. */

let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db, 5);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const { user, downloaded, item, siteHas, refetch, entryOn } = versionsKit(() => ({ t, h }));

describe("Refetch", () => {
  it("fetches the video again as a new version, keeping the one before", async () => {
    const u = await user();
    const e = await downloaded(u);
    const before = await item(u, e.id);
    expect(before.versions).toHaveLength(1);
    expect(before.refetchable).toBe(true);
    await refetch(u, e.id);
    const d = await t.db
      .selectFrom("downloads")
      .select(["profile_revision", "version_for_entry_id", "state"])
      .where("version_for_entry_id", "=", e.id)
      .executeTakeFirstOrThrow();
    expect(d).toMatchObject({ version_for_entry_id: e.id, state: "done" });
    expect(d.profile_revision).toMatch(new RegExp(`^${e.data.revision}~v-[0-9a-z]+$`));
    const after = await item(u, e.id);
    expect(after.versions).toHaveLength(2);
    const [newest, older] = after.versions;
    expect(newest).toMatchObject({ current: true, title: "Big Buck Bunny (remastered)" });
    expect(older).toMatchObject({ id: e.rendition_id, current: false });
    expect(Date.parse(newest?.fetchedAt ?? "")).toBeGreaterThanOrEqual(
      Date.parse(older?.fetchedAt ?? ""),
    );
    // Still one entry: the copy became its version, not an entry of its own.
    const entries = await t.db
      .selectFrom("library_entries")
      .select("id")
      .where("user_id", "=", u.userId)
      .where("media_id", "=", e.media_id)
      .execute();
    expect(entries).toEqual([{ id: e.id }]);
    // The stream URL moved with it, so no browser plays its cached copy of the one before.
    expect(after.streamUrl).not.toBe(before.streamUrl);
  });

  it("fetches nothing while the site has the same file, unless asked to anyway", async () => {
    const u = await user();
    const e = await downloaded(u);
    const bus = await busFor(t.db);
    const heard: unknown[] = [];
    bus.on("uroboros_downloads", (payload) => {
      const event = JSON.parse(payload) as { kind: string };
      if (event.kind === "refetch") heard.push(event);
    });
    await bus.ready;
    await refetch(u, e.id, { size: 533_932 });
    expect((await item(u, e.id)).versions).toHaveLength(1);
    await expect
      .poll(() => heard)
      .toEqual([
        { kind: "refetch", userId: u.userId, entryId: e.id, outcome: "same", error: null },
      ]);
    await refetch(u, e.id, { size: 533_932, force: true });
    expect((await item(u, e.id)).versions).toHaveLength(2);
    await expect.poll(() => heard).toHaveLength(2);
    expect(heard[1]).toMatchObject({ outcome: "queued" });
    await bus.close();
  });

  it("refuses another's entry, an upload, and a second refetch on its way", async () => {
    const [u, other] = [await user(), await user()];
    const e = await downloaded(u);
    await expect(requestRefetch(h.ctx, t.db, other.userId, e.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await requestRefetch(h.ctx, t.db, u.userId, e.id);
    const job = (await liveJobs(t.db, "probe")).find((j) => j.name === "refetch");
    await refetchEntryProcessor(await h.deps(siteHas(1)))({ data: job?.data as RefetchJob });
    await expect(requestRefetch(h.ctx, t.db, u.userId, e.id)).rejects.toMatchObject({
      code: "conflict",
      message: "this video is already being fetched again",
    });
    // An upload has nowhere to come from.
    await t.db.deleteFrom("downloads").where("version_for_entry_id", "=", e.id).execute();
    const extractor = (value: string) =>
      t.db.updateTable("media").set({ extractor: value }).where("id", "=", e.media_id).execute();
    await extractor("upload");
    await expect(requestRefetch(h.ctx, t.db, u.userId, e.id)).rejects.toMatchObject({
      code: "conflict",
      message: "this video can't be fetched again",
    });
    await extractor("generic");
    await t.db
      .updateTable("media")
      .set({ webpage_url: null })
      .where("id", "=", e.media_id)
      .execute();
    expect((await item(u, e.id)).refetchable).toBe(false);
    await t.db.deleteFrom("jobs").execute();
  });

  it("asks the site nothing while it cools down", async () => {
    const u = await user();
    const e = await downloaded(u);
    try {
      await holdSite(t.db, "video.example");
      await requestRefetch(h.ctx, t.db, u.userId, e.id);
      const job = (await liveJobs(t.db, "probe")).find((j) => j.name === "refetch");
      const run = refetchEntryProcessor(await h.deps(siteHas(1)))({
        data: job?.data as RefetchJob,
      });
      await expect(run).rejects.toBeInstanceOf(RequeueError);
      const queued = await t.db
        .selectFrom("downloads")
        .select("id")
        .where("version_for_entry_id", "=", e.id)
        .execute();
      expect(queued).toEqual([]);
    } finally {
      await t.db.deleteFrom("site_cooldowns").execute();
      await t.db.deleteFrom("jobs").where("queue", "=", "probe").execute();
    }
  });

  it("offers no refetch of a copy made with someone else's own profile", async () => {
    const [owner, friend] = [await user(), await user()];
    const e = await downloaded(owner);
    const mine = await t.db
      .insertInto("format_profiles")
      .values({ user_id: owner.userId, name: "Mine", format: "b", extra_args: [], revision: "r1" })
      .returning("id")
      .executeTakeFirstOrThrow();
    await t.db
      .updateTable("renditions")
      .set({ profile_id: mine.id })
      .where("id", "=", e.rendition_id)
      .execute();
    // Added from a share, the friend's entry plays the owner's copy, made with the owner's profile.
    const theirs = await entryOn(friend, e.media_id, e.rendition_id);
    expect((await item(friend, theirs)).refetchable).toBe(false);
    await expect(requestRefetch(h.ctx, t.db, friend.userId, theirs)).rejects.toMatchObject({
      code: "conflict",
      message: "this video can't be fetched again",
    });
    expect((await item(owner, e.id)).refetchable).toBe(true);
  });

  it("adds no second entry of a video its person has in any version", async () => {
    const [u, other] = [await user(), await user()];
    const e = await downloaded(u);
    const profile = await getProfile(t.db, e.data.profileId);
    if (profile === undefined) throw new Error("the profile is gone");
    const again = (who: SignedIn) =>
      t.db.transaction().execute((tx) =>
        queueDownload(tx, {
          userId: who.userId,
          requestId: null,
          extractor: "generic",
          videoId: e.videoId,
          url: e.data.url,
          title: null,
          profile,
        }),
      );
    expect((await again(other)).outcome).toBe("done");
    await refetch(u, e.id);
    // Someone else's refetch stored a newer copy: the one they play is still theirs.
    expect((await again(other)).outcome).toBe("skipped");
    // Switched back to the first, they keep the newer one as a version.
    const newer = (await item(u, e.id)).versions.find((v) => v.current)?.id ?? "";
    await setVersion(t.db, u.userId, e.id, e.rendition_id);
    expect((await again(u)).outcome).toBe("skipped");
    const entries = await t.db
      .selectFrom("library_entries")
      .select("user_id")
      .where("media_id", "=", e.media_id)
      .execute();
    expect(entries).toHaveLength(2);
    await setVersion(t.db, u.userId, e.id, newer);
  });

  it("gives a later download no part of a broadcast a refetch stopped early", async () => {
    const [u, later] = [await user(), await user()];
    const e = await downloaded(u);
    // A refetch of a live video, stopped before the broadcast ended (worker/fetchLive.ts).
    await t.db
      .insertInto("renditions")
      .values({
        media_id: e.media_id,
        profile_id: e.data.profileId,
        profile_revision: `${e.data.revision}~v-1~stopped-1`,
        storage_key: `media/${e.media_id}/part.mp4`,
        size_bytes: 10,
        container: "mp4",
      })
      .execute();
    const profile = await getProfile(t.db, e.data.profileId);
    if (profile === undefined) throw new Error("the profile is gone");
    await t.db.transaction().execute((tx) =>
      queueDownload(tx, {
        userId: later.userId,
        requestId: null,
        extractor: "generic",
        videoId: e.videoId,
        url: e.data.url,
        title: null,
        profile,
      }),
    );
    const theirs = await t.db
      .selectFrom("library_entries")
      .select("rendition_id")
      .where("user_id", "=", later.userId)
      .executeTakeFirstOrThrow();
    expect(theirs.rendition_id).toBe(e.rendition_id);
  });

  it("gives a later download of the video its newest copy", async () => {
    const [u, later] = [await user(), await user()];
    const e = await downloaded(u);
    await refetch(u, e.id);
    const newest = (await item(u, e.id)).versions.find((v) => v.current)?.id;
    const profile = await getProfile(t.db, e.data.profileId);
    if (profile === undefined) throw new Error("the profile is gone");
    const out = await t.db.transaction().execute((tx) =>
      queueDownload(tx, {
        userId: later.userId,
        requestId: null,
        extractor: "generic",
        videoId: e.videoId,
        url: e.data.url,
        title: null,
        profile,
      }),
    );
    expect(out.outcome).toBe("done");
    const theirs = await t.db
      .selectFrom("library_entries")
      .select("rendition_id")
      .where("user_id", "=", later.userId)
      .executeTakeFirstOrThrow();
    expect(theirs.rendition_id).toBe(newest);
  });
});
