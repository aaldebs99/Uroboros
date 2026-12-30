import { LibraryItem } from "@uroboros/contract";
import type { Scenario } from "@uroboros/ytdlp/testing";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadScenario, fetchJob, queuedFetch } from "../../test/fetchJobs.ts";
import { busFor } from "../../test/bus.ts";
import { liveJobs } from "../../test/jobs.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { createApp } from "../api/app.ts";
import { queueDownload } from "../downloads/dispatch.ts";
import { getProfile } from "../downloads/profiles.ts";
import { listExports } from "../exports/store.ts";
import type { FetchJob, RefetchJob } from "../downloads/queues.ts";
import { markOrphans, sweepRenditions } from "../storage/reaper.ts";
import { createCancelRegistry, fetchProcessor } from "../worker/fetch.ts";
import { refetchEntryProcessor } from "../worker/refetchEntry.ts";
import { getItem } from "./item.ts";
import { requestRefetch } from "./refetch.ts";
import { deleteVersion, setVersion } from "./versions.ts";

/** Versions (docs/library.md "Versions"): Refetch, switching, deleting, and what keeps a copy. */

const logger = pino({ level: "silent" });
let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db, 5);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const user = (): Promise<SignedIn> => signedIn(t.db, { username: `ver${String(++n)}` });

/**
 * The site's file: format 18 of `size` bytes, as yt-dlp says, so a copy fetched of it has a
 * fingerprint to compare (docs/library.md "Versions").
 */
const source = (size = 533_932) => ({
  format_id: "18",
  formats: [
    { format_id: "18", url: "https://video.example/18.mp4", protocol: "https", filesize: size },
  ],
});

/** Runs every fetch queued now, as the worker would, `title` the title the site gives. */
async function fetchQueued(title = "Big Buck Bunny", size?: number) {
  const deps = await h.deps(await downloadScenario([], { title, ...source(size) }));
  const jobs = await liveJobs(t.db, "download");
  for (const j of jobs) {
    await fetchProcessor(deps, createCancelRegistry())(fetchJob(j.data as FetchJob));
    await t.db
      .deleteFrom("jobs")
      .where("queue", "=", "download")
      .where("key", "=", j.key)
      .execute();
  }
}

/** A video `u` downloaded, with a page to fetch it again from. */
async function downloaded(u: SignedIn) {
  const videoId = `vervid${String(++n)}`;
  const data = await queuedFetch(t.db, videoId, [u]);
  await fetchProcessor(
    await h.deps(await downloadScenario([], source())),
    createCancelRegistry(),
  )(fetchJob(data));
  const entry = await t.db
    .selectFrom("library_entries")
    .select(["id", "media_id", "rendition_id"])
    .where("user_id", "=", u.userId)
    .where("media_id", "in", (eb) =>
      eb.selectFrom("media").select("id").where("video_id", "=", videoId),
    )
    .executeTakeFirstOrThrow();
  await t.db
    .updateTable("media")
    .set({ webpage_url: `https://video.example/${videoId}` })
    .where("id", "=", entry.media_id)
    .execute();
  return { ...entry, videoId, data };
}

const item = (u: SignedIn, entryId: string) => getItem(t.db, u.userId, entryId, 60);

/** yt-dlp answering a refetch's question about the site's file now, `size` bytes. */
function siteHas(size: number): Scenario {
  const info = JSON.stringify({ id: "x", title: "Big Buck Bunny", ...source(size) });
  return {
    steps: [],
    variants: [{ whenArg: "--dump-single-json", steps: [{ stdout: info }] }],
  };
}

/**
 * Refetch as a person asks it, then its job (asking the site, which has a file of `size` bytes),
 * then the fetch it queued, if it queued one.
 */
async function refetch(
  u: SignedIn,
  entryId: string,
  opts: { size?: number; force?: boolean } = {},
) {
  await requestRefetch(h.ctx, t.db, u.userId, entryId, opts.force ?? false);
  for (const j of (await liveJobs(t.db, "probe")).filter((j) => j.name === "refetch")) {
    const deps = await h.deps(siteHas(opts.size ?? 999));
    await refetchEntryProcessor(deps)({ data: j.data as RefetchJob });
    await t.db.deleteFrom("jobs").where("queue", "=", "probe").where("key", "=", j.key).execute();
  }
  await fetchQueued("Big Buck Bunny (remastered)", opts.size);
}

const versionsRow = (entryId: string) =>
  t.db
    .selectFrom("entry_versions")
    .select("rendition_id")
    .where("entry_id", "=", entryId)
    .execute();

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
    });
    await t.db
      .updateTable("media")
      .set({ webpage_url: null })
      .where("id", "=", e.media_id)
      .execute();
    expect((await item(u, e.id)).refetchable).toBe(false);
    await t.db.deleteFrom("jobs").execute();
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

describe("switching and deleting versions", () => {
  async function twoVersions() {
    const u = await user();
    const e = await downloaded(u);
    await refetch(u, e.id);
    const current = (await item(u, e.id)).versions.find((v) => v.current)?.id ?? "";
    return { u, e, first: e.rendition_id, current };
  }

  it("plays another version, keeping the one it played", async () => {
    const { u, e, first, current } = await twoVersions();
    await setVersion(t.db, u.userId, e.id, first);
    const it = await item(u, e.id);
    expect(it.versions.find((v) => v.current)?.id).toBe(first);
    expect((await versionsRow(e.id)).map((r) => r.rendition_id)).toEqual([current]);
  });

  it("removes a version, the newest left playing when it was the current one", async () => {
    const { u, e, first, current } = await twoVersions();
    await deleteVersion(t.db, u.userId, e.id, current);
    expect((await item(u, e.id)).versions.map((v) => [v.id, v.current])).toEqual([[first, true]]);
    await expect(deleteVersion(t.db, u.userId, e.id, first)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("keeps a kept version's file from the reaper, and lets it go once removed", async () => {
    const { u, e, first, current } = await twoVersions();
    await markOrphans(t.db);
    await sweepRenditions(t.db, -1000);
    const exists = async (id: string) =>
      (await t.db.selectFrom("renditions").select("id").where("id", "=", id).executeTakeFirst()) !==
      undefined;
    expect(await exists(first)).toBe(true);
    await deleteVersion(t.db, u.userId, e.id, first);
    await markOrphans(t.db);
    await sweepRenditions(t.db, -1000);
    expect(await exists(first)).toBe(false);
    expect(await exists(current)).toBe(true);
  });

  it("calls a clip made from the version it played before not current", async () => {
    const { u, e, first } = await twoVersions();
    await t.db
      .insertInto("exports")
      .values({
        user_id: u.userId,
        entry_id: e.id,
        rendition_id: first,
        cuts: "[]",
        created_at: new Date(),
        clip_start: 1,
        clip_end: 2,
      })
      .execute();
    const [copy] = await listExports(t.db, u.userId);
    expect(copy).toMatchObject({ entryId: e.id, current: false });
    await setVersion(t.db, u.userId, e.id, first);
    expect((await listExports(t.db, u.userId))[0]).toMatchObject({ current: true });
  });

  it("refuses someone else's entry and a copy that isn't one of its versions", async () => {
    const { u, e, first } = await twoVersions();
    const other = await user();
    await expect(setVersion(t.db, other.userId, e.id, first)).rejects.toMatchObject({
      code: "not_found",
    });
    const stranger = await downloaded(other);
    await expect(setVersion(t.db, u.userId, e.id, stranger.rendition_id)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("the version routes", () => {
  const app = (s: SignedIn) =>
    asUser(
      createApp({ db: t.db, version: "0.1.5", logger, downloads: h.ctx }, { webDist: null }),
      s,
    );

  it("refetches, switches and deletes over HTTP; a shared viewer sees no versions", async () => {
    const u = await user();
    const e = await downloaded(u);
    const res = await app(u).request(`/api/library/${e.id}/refetch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ force: true }),
    });
    expect(res.status).toBe(202);
    const [job] = (await liveJobs(t.db, "probe")).filter((j) => j.name === "refetch");
    expect(job?.data).toEqual({ entryId: e.id, userId: u.userId, force: true });
    await refetchEntryProcessor(await h.deps(siteHas(1)))({ data: job?.data as RefetchJob });
    await t.db.deleteFrom("jobs").where("queue", "=", "probe").execute();
    await fetchQueued();
    const it = LibraryItem.parse(await (await app(u).request(`/api/library/${e.id}`)).json());
    expect(it.versions).toHaveLength(2);
    const put = await app(u).request(`/api/library/${e.id}/version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ versionId: e.rendition_id }),
    });
    expect(put.status).toBe(204);
    const current = it.versions.find((v) => v.current)?.id ?? "";
    const del = await app(u).request(`/api/library/${e.id}/versions/${current}`, {
      method: "DELETE",
    });
    expect(del.status).toBe(204);
  });
});
