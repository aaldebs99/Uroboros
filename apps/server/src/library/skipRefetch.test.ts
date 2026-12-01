import type { OpenAPIHono } from "@hono/zod-openapi";
import { LibraryItem, LibraryPage } from "@uroboros/contract";
import { sql } from "kysely";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { liveJobs } from "../../test/jobs.ts";
import { seedDownloadedEntry, seedEntry, seedProfileless } from "../../test/library.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { listLibraryPage } from "./query.ts";
import { latestDownload, latestDownloads, quietSkipsJobKey, skipsJobKey } from "./skipRefetch.ts";

const logger = pino({ level: "silent" });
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

const app = (s: SignedIn): OpenAPIHono =>
  asUser(createApp({ db: t.db, version: "t", logger, downloads: h.ctx }, { webDist: null }), s);
const user = () => signedIn(t.db, { username: `sr${String(++n)}` });
const refetch = (s: SignedIn, entryId: string) =>
  app(s).request(`/api/library/${entryId}/skip-segments/refetch`, { method: "POST" });
const refresh = (s: SignedIn, entryId: string) =>
  app(s).request(`/api/library/${entryId}/skip-segments/refresh`, { method: "POST" });
const item = async (s: SignedIn, entryId: string) =>
  LibraryItem.parse(await (await app(s).request(`/api/library/${entryId}`)).json());
const skipsJobs = async () => (await liveJobs(t.db, "probe")).filter((j) => j.name === "skips");

async function shareWith(owner: SignedIn, friend: SignedIn, entryId: string) {
  const share = await t.db
    .insertInto("shares")
    .values({ owner_id: owner.userId, entry_id: entryId, mode: "people" })
    .returning("id")
    .executeTakeFirstOrThrow();
  await t.db
    .insertInto("share_people")
    .values({ share_id: share.id, user_id: friend.userId })
    .execute();
}

describe("refetching an entry's SponsorBlock segments", () => {
  it("queues one probe job per entry, however often it is asked while that one waits", async () => {
    const me = await user();
    const e = await seedDownloadedEntry(t.db, me.userId);
    expect((await refetch(me, e.entryId)).status).toBe(202);
    expect((await refetch(me, e.entryId)).status).toBe(202);
    const jobs = (await skipsJobs()).filter((j) => j.key === skipsJobKey(e.entryId));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.data).toEqual({ entryId: e.entryId, userId: me.userId });
    expect(jobs[0]?.attempts).toBe(0);
  });

  it("is 404 for someone else's entry, shared with the caller or not", async () => {
    const [owner, friend] = [await user(), await user()];
    const e = await seedDownloadedEntry(t.db, owner.userId);
    expect((await refetch(friend, e.entryId)).status).toBe(404);
    await shareWith(owner, friend, e.entryId);
    expect((await refetch(friend, e.entryId)).status).toBe(404);
    expect((await item(friend, e.entryId)).sponsorSegmentsRefetchable).toBe(false);
  });

  it("is 409 for a video with no segments to fetch, and the item says so", async () => {
    const me = await user();
    const cases = [
      // An upload: no download made it.
      await seedProfileless(t.db, me.userId, { uploadedBy: me.userId }),
      // No download row either (a file the download history no longer names).
      await seedEntry(t.db, me.userId),
      // Its extra arguments cut the file: SponsorBlock's times no longer fit it.
      await seedDownloadedEntry(t.db, me.userId, {
        args: { extraArgs: ["--sponsorblock-remove=sponsor"] },
      }),
      await seedDownloadedEntry(t.db, me.userId, {
        args: { extraArgs: ["--download-sections", "*0-60"] },
      }),
      // SponsorBlock covers YouTube alone.
      await seedDownloadedEntry(t.db, me.userId, { extractor: "vimeo" }),
    ];
    for (const e of cases) {
      const res = await refetch(me, e.entryId);
      expect(res.status, e.entryId).toBe(409);
      expect(((await res.json()) as { code: string }).code).toBe("conflict");
      expect((await item(me, e.entryId)).sponsorSegmentsRefetchable).toBe(false);
    }
    const ids = new Set(cases.map((e) => skipsJobKey(e.entryId)));
    expect((await skipsJobs()).filter((j) => ids.has(j.key ?? ""))).toEqual([]);
  });

  it("is offered on the owner's own downloaded YouTube video", async () => {
    const me = await user();
    const e = await seedDownloadedEntry(t.db, me.userId);
    expect((await item(me, e.entryId)).sponsorSegmentsRefetchable).toBe(true);
  });

  it("is offered on an audio download too, and on one whose extra arguments keep its times", async () => {
    const me = await user();
    for (const args of [
      { audioOnly: true, audioFormat: "opus" },
      { extraArgs: ["--embed-chapters"] },
    ]) {
      const e = await seedDownloadedEntry(t.db, me.userId, { args });
      expect((await refetch(me, e.entryId)).status).toBe(202);
      expect((await item(me, e.entryId)).sponsorSegmentsRefetchable).toBe(true);
    }
  });

  it("finds the file's latest download by index, not by reading the whole download history", async () => {
    const me = await user();
    const e = await seedDownloadedEntry(t.db, me.userId);
    const plan = await t.db.transaction().execute(async (tx) => {
      await sql`SET LOCAL enable_seqscan = off`.execute(tx);
      const rows = await latestDownload(tx, e.renditionId).explain();
      return rows.map((r) => String(r["QUERY PLAN"])).join("\n");
    });
    expect(plan).toContain("downloads_rendition_idx");
  });
});

describe("a library page's entries", () => {
  const listed = async (s: SignedIn) => {
    const res = await app(s).request("/api/library");
    expect(res.status).toBe(200);
    const page = LibraryPage.parse(await res.json());
    return new Map(page.entries.map((e) => [e.id, e.sponsorSegmentsRefetchable]));
  };

  it("say which can fetch their SponsorBlock segments again, as each one's item does", async () => {
    const me = await user();
    const offered = [
      await seedDownloadedEntry(t.db, me.userId),
      await seedDownloadedEntry(t.db, me.userId, {
        args: { audioOnly: true, audioFormat: "opus" },
      }),
      await seedDownloadedEntry(t.db, me.userId, { args: { extraArgs: ["--embed-chapters"] } }),
    ];
    const withheld = [
      await seedProfileless(t.db, me.userId, { uploadedBy: me.userId }),
      await seedEntry(t.db, me.userId),
      await seedDownloadedEntry(t.db, me.userId, {
        args: { extraArgs: ["--sponsorblock-remove=sponsor"] },
      }),
      await seedDownloadedEntry(t.db, me.userId, { extractor: "vimeo" }),
    ];
    const page = await listed(me);
    for (const e of offered) expect(page.get(e.entryId), e.entryId).toBe(true);
    for (const e of withheld) expect(page.get(e.entryId), e.entryId).toBe(false);
  });

  it("go by each file's latest download", async () => {
    const me = await user();
    const e = await seedDownloadedEntry(t.db, me.userId);
    const first = await t.db
      .selectFrom("downloads")
      .select(["user_id", "profile_id", "profile_revision", "args", "video_id", "url", "fetch_key"])
      .where("rendition_id", "=", e.renditionId)
      .executeTakeFirstOrThrow();
    // Downloaded again later with a profile that cuts the file: SponsorBlock's times no longer fit.
    await t.db
      .insertInto("downloads")
      .values({
        ...first,
        args: JSON.stringify({
          ...(first.args as object),
          extraArgs: ["--download-sections", "*0-60"],
        }),
        extractor: "youtube",
        state: "done",
        rendition_id: e.renditionId,
        created_at: sql<Date>`now() + interval '1 minute'`,
      })
      .execute();
    expect((await listed(me)).get(e.entryId)).toBe(false);
    expect((await item(me, e.entryId)).sponsorSegmentsRefetchable).toBe(false);
  });

  it("find their files' latest downloads by index, not by reading the whole download history", async () => {
    const me = await user();
    const [a, b] = [
      await seedDownloadedEntry(t.db, me.userId),
      await seedDownloadedEntry(t.db, me.userId),
    ];
    const plan = await t.db.transaction().execute(async (tx) => {
      await sql`SET LOCAL enable_seqscan = off`.execute(tx);
      const rows = await latestDownloads(tx, [a.renditionId, b.renditionId]).explain();
      return rows.map((r) => String(r["QUERY PLAN"])).join("\n");
    });
    expect(plan).toContain("downloads_rendition_idx");
  });

  it("never offer it on someone else's video listed through a share", async () => {
    const [owner, friend] = [await user(), await user()];
    const e = await seedDownloadedEntry(t.db, owner.userId);
    await shareWith(owner, friend, e.entryId);
    const page = await listLibraryPage(
      t.db,
      friend.userId,
      { entry: e.entryId },
      {
        ownerId: owner.userId,
      },
    );
    expect(page.entries.map((x) => [x.id, x.sponsorSegmentsRefetchable])).toEqual([
      [e.entryId, false],
    ]);
  });
});

describe("refreshing an entry's SponsorBlock segments quietly, as its page opens", () => {
  const quietJobs = async (entryId: string) =>
    (await skipsJobs()).filter((j) => j.key === quietSkipsJobKey(entryId));

  it("queues a quiet probe job at most once an hour per file", async () => {
    const me = await user();
    const e = await seedDownloadedEntry(t.db, me.userId);
    expect((await refresh(me, e.entryId)).status).toBe(202);
    // Opened again (another tab, a reload) within the hour: nothing new.
    expect((await refresh(me, e.entryId)).status).toBe(204);
    const jobs = await quietJobs(e.entryId);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.data).toEqual({ entryId: e.entryId, userId: me.userId, quiet: true });
    // An hour on, it is due again.
    await t.db
      .updateTable("renditions")
      .set({ skips_refreshed_at: sql<Date>`now() - interval '61 minutes'` })
      .where("id", "=", e.renditionId)
      .execute();
    expect((await refresh(me, e.entryId)).status).toBe(202);
  });

  it("does nothing for a video with no segments to fetch, and is 404 for someone else's entry", async () => {
    const [me, other] = [await user(), await user()];
    const upload = await seedProfileless(t.db, me.userId, { uploadedBy: me.userId });
    expect((await refresh(me, upload.entryId)).status).toBe(204);
    expect(await quietJobs(upload.entryId)).toEqual([]);
    const theirs = await seedDownloadedEntry(t.db, other.userId);
    expect((await refresh(me, theirs.entryId)).status).toBe(404);
    expect(await quietJobs(theirs.entryId)).toEqual([]);
  });

  it("leaves Refetch its own job, so asking still says how it went", async () => {
    const me = await user();
    const e = await seedDownloadedEntry(t.db, me.userId);
    expect((await refresh(me, e.entryId)).status).toBe(202);
    expect((await refetch(me, e.entryId)).status).toBe(202);
    expect(await quietJobs(e.entryId)).toHaveLength(1);
    expect((await skipsJobs()).filter((j) => j.key === skipsJobKey(e.entryId))).toHaveLength(1);
  });
});
