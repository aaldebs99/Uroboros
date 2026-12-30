import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { liveJobs } from "../../test/jobs.ts";
import { seedDownloadedEntry } from "../../test/library.ts";
import { TestDb } from "../../test/testDb.ts";
import { quietSkipsJobKey } from "../library/skipRefetch.ts";
import { recheckYoungVideos } from "./recheck.ts";

let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

/** YYYYMMDD, `days` before today: how media rows keep an upload date. */
const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");

/** A downloaded YouTube video, its file made now and uploaded yesterday unless `over` says. */
async function video(
  over: {
    extractor?: string;
    fileDaysOld?: number;
    uploadDate?: string | null;
    refreshedHoursAgo?: number;
  } = {},
) {
  const me = await signedIn(t.db, { username: `rc${String(++n)}` });
  const e = await seedDownloadedEntry(t.db, me.userId, {
    videoId: `rcvid${String(n)}`,
    ...(over.extractor === undefined ? {} : { extractor: over.extractor }),
  });
  await t.db
    .updateTable("media")
    .set({ upload_date: over.uploadDate === undefined ? daysAgo(1) : over.uploadDate })
    .where("id", "=", e.mediaId)
    .execute();
  // A row's creation time can't be set through the table's type: only a test backdates it.
  await sql`UPDATE renditions SET created_at = now() - make_interval(days => ${over.fileDaysOld ?? 0})
    WHERE id = ${e.renditionId}`.execute(t.db);
  await t.db
    .updateTable("renditions")
    .set({
      skips_refreshed_at:
        over.refreshedHoursAgo === undefined
          ? null
          : sql<Date>`now() - make_interval(hours => ${over.refreshedHoursAgo})`,
    })
    .where("id", "=", e.renditionId)
    .execute();
  return { ...e, userId: me.userId };
}

/** The quiet `skips` jobs queued, by entry. */
const quietJobs = async () =>
  new Map(
    (await liveJobs(t.db, "probe"))
      .filter((j) => j.name === "skips")
      .map((j) => [j.key, j.data as { entryId: string; userId: string; quiet?: boolean }]),
  );

const refreshedAt = async (renditionId: string) =>
  (
    await t.db
      .selectFrom("renditions")
      .select("skips_refreshed_at")
      .where("id", "=", renditionId)
      .executeTakeFirstOrThrow()
  ).skips_refreshed_at;

describe("re-checking new videos with SponsorBlock (docs/automation.md#sponsorblock)", () => {
  it("queues a quiet refresh of a new YouTube video, claiming the file's turn", async () => {
    const fresh = await video();
    const undated = await video({ uploadDate: null });
    const yesterday = await video({ refreshedHoursAgo: 25 });
    await t.db.deleteFrom("task_events").execute();
    await recheckYoungVideos(h.ctx);
    const jobs = await quietJobs();
    for (const v of [fresh, undated, yesterday]) {
      expect(jobs.get(quietSkipsJobKey(v.entryId))).toEqual({
        entryId: v.entryId,
        userId: v.userId,
        quiet: true,
        recheck: true,
      });
      expect(await refreshedAt(v.renditionId)).not.toBeNull();
    }
    // The pass is logged in Admin › Health's Events (docs/health.md), and so is an empty one.
    await recheckYoungVideos(h.ctx);
    const passes = await t.db
      .selectFrom("task_events")
      .select(["task", "outcome", "summary"])
      .orderBy("at")
      .execute();
    expect(passes).toEqual([
      {
        task: "sponsorblock_recheck",
        outcome: "did_something",
        summary: "Asking SponsorBlock again about 3 new videos",
      },
      {
        task: "sponsorblock_recheck",
        outcome: "nothing",
        summary: "No new video due to be asked about again",
      },
    ]);
  });

  it("leaves a week-old file, an upload over a week old, another site, and one refreshed today", async () => {
    const oldFile = await video({ fileDaysOld: 8 });
    const oldUpload = await video({ uploadDate: daysAgo(30) });
    const vimeo = await video({ extractor: "vimeo" });
    const today = await video({ refreshedHoursAgo: 2 });
    await recheckYoungVideos(h.ctx);
    const jobs = await quietJobs();
    for (const v of [oldFile, oldUpload, vimeo, today]) {
      expect(jobs.has(quietSkipsJobKey(v.entryId))).toBe(false);
    }
    expect(await refreshedAt(oldFile.renditionId)).toBeNull();
  });

  it("asks once a day: a second pass queues nothing", async () => {
    await video();
    expect(await recheckYoungVideos(h.ctx)).toBeGreaterThan(0);
    expect(await recheckYoungVideos(h.ctx)).toBe(0);
  });

  it("queues a batch at a time, the rest in later passes", async () => {
    const vs = [await video(), await video(), await video()];
    expect(await recheckYoungVideos(h.ctx, 2)).toBe(2);
    expect(await recheckYoungVideos(h.ctx, 2)).toBe(1);
    const jobs = await quietJobs();
    for (const v of vs) expect(jobs.has(quietSkipsJobKey(v.entryId))).toBe(true);
  });

  it("asks for a file several people have once, as its first owner", async () => {
    const first = await video();
    const other = await signedIn(t.db, { username: `rc${String(++n)}` });
    const later = await t.db
      .insertInto("library_entries")
      .values({ user_id: other.userId, media_id: first.mediaId, rendition_id: first.renditionId })
      .returning("id")
      .executeTakeFirstOrThrow();
    await recheckYoungVideos(h.ctx);
    const jobs = await quietJobs();
    expect(jobs.has(quietSkipsJobKey(first.entryId))).toBe(true);
    expect(jobs.has(quietSkipsJobKey(later.id))).toBe(false);
  });
});
