import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type SignedIn } from "../../test/auth.ts";
import {
  cookieFetches,
  COOKIES_KEY,
  cookiesText,
  downloadOf,
  FETCH_SITE,
  jobOf,
  MARKER,
  WALL,
} from "../../test/cookies.ts";
import { seededDefault } from "../../test/downloads.ts";
import { downloadScenario, queuedFetch } from "../../test/fetchJobs.ts";
import { liveJobs } from "../../test/jobs.ts";
import { seedEntry } from "../../test/library.ts";
import { holdSite } from "../../test/rateLimits.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { cancelDownload, queueDownload, retryDownload } from "../downloads/dispatch.ts";
import { ownRevision } from "../downloads/ownCopy.ts";
import { downloadRows, toDownloads } from "../downloads/serialize.ts";
import { saveLogin } from "../siteLogins/store.ts";
import { stoppedRevision, supersedeStopped } from "./fetchLive.ts";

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

const lastUsed = async (u: SignedIn) =>
  (
    await testDb.db
      .selectFrom("site_cookies")
      .select("last_used_at")
      .where("user_id", "=", u.userId)
      .executeTakeFirstOrThrow()
  ).last_used_at;

describe("a fetch and saved cookies", () => {
  it("never has them unless their owner said yes, whatever it fails with", async () => {
    const u = await f.person();
    await queuedFetch(testDb.db, "ck-never", [u]);
    const wall = await f.runFetch(u, "ck-never", WALL);
    expect(wall.argvs.flat()).not.toContain("--cookies");
    await retryDownload(
      h.ctx,
      { userId: u.userId, role: "member", via: "session" },
      (await downloadOf(testDb.db, u.userId, "ck-never")).id,
    );
    const again = await f.runFetch(u, "ck-never", await f.seen());
    expect(again.argvs.flat()).not.toContain("--cookies");
    expect(await downloadOf(testDb.db, u.userId, "ck-never")).toMatchObject({ state: "done" });
    expect(await lastUsed(u)).toBeNull();
  });

  it("has them once its owner says yes, for that download alone", async () => {
    const u = await f.person();
    await f.failed(u, "ck-yes");
    await f.failed(u, "ck-other");
    await f.yes(u, "ck-yes");
    const { error } = await f.runFetch(u, "ck-yes", await f.seen());
    expect(error).toBeNull();
    expect(await h.lastCopied("seen")).toBe(cookiesText(SITE));
    expect(await downloadOf(testDb.db, u.userId, "ck-yes")).toMatchObject({ state: "done" });
    expect(await lastUsed(u)).not.toBeNull();
    // The other is as it was, and its Retry has none.
    const other = await downloadOf(testDb.db, u.userId, "ck-other");
    expect(other).toMatchObject({ state: "failed", cookies_ok_at: null });
    await retryDownload(h.ctx, { userId: u.userId, role: "member", via: "session" }, other.id);
    expect((await f.runFetch(u, "ck-other", await f.seen())).argvs.flat()).not.toContain(
      "--cookies",
    );
  });

  it("leaves no trace of them in the store, the scratch or the database", async () => {
    const u = await f.person();
    await f.failed(u, "ck-trace");
    await f.yes(u, "ck-trace");
    const cookies = `SID=${MARKER}; Domain=.${SITE}`;
    await f.runFetch(
      u,
      "ck-trace",
      await downloadScenario([{ stderr: `WARNING: the site was sent ${MARKER}\n` }], {
        cookies,
        formats: [{ format_id: "0", url: "http://127.0.0.1:18765/clip.mp4", cookies }],
      }),
    );
    // Stored, or there would be nothing of this run's to look through.
    expect(await downloadOf(testDb.db, u.userId, "ck-trace")).toMatchObject({ state: "done" });
    for (const root of [h.root, h.workDir]) {
      for (const f of await readdir(root, { recursive: true, withFileTypes: true })) {
        if (!f.isFile()) continue;
        expect(await readFile(join(f.parentPath, f.name), "utf8")).not.toContain(MARKER);
      }
    }
    await f.failed(u, "ck-trace-2");
    await f.yes(u, "ck-trace-2");
    await f.runFetch(u, "ck-trace-2", {
      steps: [{ stderr: `ERROR: [x] 1: Private video, asked with ${MARKER}\n` }],
      exitCode: 1,
    });
    const row = await downloadOf(testDb.db, u.userId, "ck-trace-2");
    expect(row).toMatchObject({ state: "failed", error_kind: "private" });
    expect(JSON.stringify(row)).not.toContain(MARKER);
  });

  it("ends the yes when it fails: Retry goes without them", async () => {
    const u = await f.person();
    await f.failed(u, "ck-ends");
    const before = await downloadOf(testDb.db, u.userId, "ck-ends");
    await f.yes(u, "ck-ends");
    await f.runFetch(u, "ck-ends", WALL);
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
    expect((await f.runFetch(u, "ck-ends", await f.seen())).argvs.flat()).not.toContain(
      "--cookies",
    );
  });

  it("ends the yes on the row itself, however the download ends: the release before's Retry has none", async () => {
    const u = await f.person();
    await f.failed(u, "ck-old");
    await f.yes(u, "ck-old");
    await f.runFetch(u, "ck-old", WALL);
    // A replica of the release before queues it again as it does any, knowing nothing of cookies.
    const oldRetry = (video: string) =>
      testDb.db
        .updateTable("downloads")
        .set({ state: "queued", dispatched_at: null, error_kind: null, finished_at: null })
        .where("user_id", "=", u.userId)
        .where("video_id", "=", video)
        .execute();
    await oldRetry("ck-old");
    const after = await f.runFetch(u, "ck-old", WALL);
    expect(after.argvs.flat()).not.toContain("--cookies");
    await f.failed(u, "ck-cancel");
    await f.yes(u, "ck-cancel");
    const { id } = await downloadOf(testDb.db, u.userId, "ck-cancel");
    await cancelDownload(h.ctx, { userId: u.userId, role: "member", via: "session" }, id);
    await oldRetry("ck-cancel");
    expect((await f.runFetch(u, "ck-cancel", WALL)).argvs.flat()).not.toContain("--cookies");
  });

  it("isn't asked again once the site refused the account", async () => {
    const u = await f.person();
    await f.failed(u, "ck-403");
    await f.yes(u, "ck-403");
    await f.runFetch(u, "ck-403", {
      steps: [{ stderr: "ERROR: Unable to download webpage: HTTP Error 403: Forbidden\n" }],
      exitCode: 1,
    });
    expect(await downloadOf(testDb.db, u.userId, "ck-403")).toMatchObject({
      state: "failed",
      error_kind: "network",
    });
  });

  it("goes back to everyone's fetch when the cookies were removed before it ran", async () => {
    const u = await f.person();
    await f.failed(u, "ck-removed");
    const before = await downloadOf(testDb.db, u.userId, "ck-removed");
    await f.yes(u, "ck-removed");
    const own = await jobOf(testDb.db, u.userId, "ck-removed");
    await testDb.db.deleteFrom("site_cookies").where("user_id", "=", u.userId).execute();
    const { argvs, error } = await f.runFetch(u, "ck-removed", WALL);
    expect(error).toBeNull();
    expect(argvs).toEqual([]);
    const row = await downloadOf(testDb.db, u.userId, "ck-removed");
    expect(row).toMatchObject({
      state: "queued",
      fetch_key: before.fetch_key,
      cookies_ok_at: null,
    });
    expect(row.dispatched_at).not.toBeNull();
    expect(row.fetch_key).not.toBe(own.fetchKey);
  });

  it("starts at a second yes though a job of the first still waits", async () => {
    const u = await f.person();
    await f.failed(u, "ck-second");
    await f.yes(u, "ck-second");
    const own = await jobOf(testDb.db, u.userId, "ck-second");
    // As a replica of the release before leaves it: put off, under the download's own key.
    await h.queues.download.removeQueued(own.fetchKey);
    await h.queues.download.add("fetch", own, { key: own.fetchKey, delayMs: 3_600_000 });
    await testDb.db
      .updateTable("downloads")
      .set({ error_kind: "rate_limited", retry_at: new Date(Date.now() + 3_600_000) })
      .where("fetch_key", "=", own.fetchKey)
      .execute();
    await f.yes(u, "ck-second");
    const job = await h.queues.download.get(own.fetchKey);
    expect(job?.runAt.getTime()).toBeLessThan(Date.now() + 60_000);
  });

  it("fetches the subtitles with them too, whatever the server's subtitle limit", async () => {
    const u = await f.person();
    await holdSite(testDb.db, SITE, "subtitles", 3_600_000);
    await f.failed(u, "ck-subs");
    await f.yes(u, "ck-subs");
    const subtitles = {
      en: [{ url: "http://127.0.0.1:18765/en.vtt", ext: "vtt", name: "English" }],
    };
    const { argvs } = await f.runFetch(u, "ck-subs", await downloadScenario([], { subtitles }));
    const subs = argvs.find((a) => a.includes("--write-subs"));
    expect(subs).toContain("--cookies");
    expect((await liveJobs(testDb.db, "probe")).filter((j) => j.name === "subtitles")).toEqual([]);
    await testDb.db.deleteFrom("site_cooldowns").execute();
  });

  it("tries again with them after a dropped connection, and not after a failure it can't name", async () => {
    const u = await f.person();
    await f.failed(u, "ck-net");
    await f.yes(u, "ck-net");
    const dropped: Scenario = {
      steps: [{ stderr: "ERROR: Unable to download webpage: Connection reset by peer\n" }],
      exitCode: 1,
    };
    await f.runFetch(u, "ck-net", dropped);
    expect((await downloadOf(testDb.db, u.userId, "ck-net")).state).toBe("running");
    expect((await f.runFetch(u, "ck-net", await f.seen(), 1)).argvs.flat()).toContain("--cookies");
    await f.failed(u, "ck-unknown");
    await f.yes(u, "ck-unknown");
    await f.runFetch(u, "ck-unknown", { steps: [{ stderr: "ERROR: odd\n" }], exitCode: 1 });
    expect((await downloadOf(testDb.db, u.userId, "ck-unknown")).state).toBe("failed");
  });

  it("takes them in place of the person's saved logins", async () => {
    const u = await f.person();
    await saveLogin(testDb.db, COOKIES_KEY, u.userId, "vimeo", { username: "a", password: "pw12" });
    await f.failed(u, "ck-logins");
    expect((await h.lastArgvs()).flat()).toContain("--netrc");
    await f.yes(u, "ck-logins");
    expect((await f.runFetch(u, "ck-logins", await f.seen())).argvs.flat()).not.toContain(
      "--netrc",
    );
  });

  it("keeps the file its own: nobody else waiting, or asking later, is given it", async () => {
    const [mine, theirs] = [await f.person(), await f.person(false)];
    await queuedFetch(testDb.db, "ck-own", [mine, theirs]);
    await f.runFetch(mine, "ck-own", WALL);
    await f.yes(mine, "ck-own");
    await f.runFetch(mine, "ck-own", await f.seen());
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
    const { argvs } = await f.runFetch(theirs, "ck-own", WALL);
    expect(argvs).toHaveLength(1);
    expect(await downloadOf(testDb.db, theirs.userId, "ck-own")).toMatchObject({ state: "failed" });
  });

  it("takes the copy everyone has when there is one by then, and asks the site nothing", async () => {
    const [mine, theirs] = [await f.person(), await f.person(false)];
    await f.failed(mine, "ck-stored");
    await queuedFetch(testDb.db, "ck-stored", [theirs]);
    await f.runFetch(theirs, "ck-stored", await downloadScenario());
    await f.yes(mine, "ck-stored");
    expect((await f.runFetch(mine, "ck-stored", WALL)).argvs).toEqual([]);
    expect(await downloadOf(testDb.db, mine.userId, "ck-stored")).toMatchObject({ state: "done" });
    expect(await lastUsed(mine)).toBeNull();
  });

  it.each([
    ["with them after one without", false, true],
    ["without them after one with", true, false],
  ])("takes the place of a recording stopped early: %s", async (_how, hadThen, hasNow) => {
    const u = await f.person();
    const old = await seedEntry(testDb.db, u.userId);
    const { profile_id: profileId, profile_revision: plain } = await testDb.db
      .selectFrom("renditions")
      .select(["profile_id", "profile_revision"])
      .where("id", "=", old.renditionId)
      .executeTakeFirstOrThrow();
    const under = (cookies: boolean) => (cookies ? ownRevision(plain, u.userId) : plain);
    await testDb.db
      .updateTable("renditions")
      .set({ profile_revision: stoppedRevision(under(hadThen)) })
      .where("id", "=", old.renditionId)
      .execute();
    const whole = await testDb.db
      .insertInto("renditions")
      .values({
        media_id: old.mediaId,
        profile_id: profileId,
        profile_revision: under(hasNow),
        storage_key: `media/${old.mediaId}/whole.mp4`,
        size_bytes: 10,
        container: "mp4",
      })
      .returning(["id", "media_id"])
      .executeTakeFirstOrThrow();
    const data = { profileId: profileId ?? "", revision: under(hasNow) };
    await testDb.db.transaction().execute((tx) => supersedeStopped(tx, data, whole, u.userId));
    const entries = await testDb.db
      .selectFrom("library_entries")
      .select(["id", "rendition_id"])
      .where("user_id", "=", u.userId)
      .execute();
    expect(entries).toEqual([{ id: old.entryId, rendition_id: whole.id }]);
  });
});
