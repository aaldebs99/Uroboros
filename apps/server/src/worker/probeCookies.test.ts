import { randomUUID } from "node:crypto";
import { fixture, type Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { COOKIES_KEY, cookiesText, haveCookies } from "../../test/cookies.ts";
import { busFor, nextMessage } from "../../test/bus.ts";
import { seededDefault } from "../../test/downloads.ts";
import { eventually } from "../../test/eventually.ts";
import { liveJobs } from "../../test/jobs.ts";
import { listedNotices } from "../../test/notices.ts";
import { holdSite } from "../../test/rateLimits.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { useCookies } from "../downloads/withCookies.ts";
import { deleteCookies } from "../siteCookies/store.ts";
import { probeProcessor } from "./probe.ts";

let testDb: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let user: SignedIn;
let n = 0;

beforeAll(async () => {
  testDb = await TestDb.create();
  h = await workerHarness(testDb.db);
});
beforeEach(async () => {
  user = await signedIn(testDb.db, { username: `pc${String(++n)}` });
  await haveCookies(testDb.db, user.userId, "youtube.com");
});
afterAll(async () => {
  await h.close();
  await testDb.close();
});

const WALL: Scenario = {
  steps: [{ stderr: "ERROR: [youtube] x: Sign in to confirm your age\n" }],
  exitCode: 1,
};
const LIMITED: Scenario = {
  steps: [{ stderr: "ERROR: [youtube] x: HTTP Error 429: Too Many Requests\n" }],
  exitCode: 1,
};

async function pasted(url = "https://www.youtube.com/watch?v=aqz-KE-bpKQ"): Promise<string> {
  const p = await seededDefault(testDb.db);
  const row = await testDb.db
    .insertInto("download_requests")
    .values({ user_id: user.userId, url, profile_id: p.id, intent: "download" })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}
const load = (id: string) =>
  testDb.db
    .selectFrom("download_requests")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
async function look(id: string, scenario: Scenario) {
  const base = await h.deps(scenario);
  const deps = { ...base, ytdlp: { ...base.ytdlp, secretsKey: COOKIES_KEY } };
  const error = await probeProcessor(deps)({ data: { requestId: id } }).then(
    () => null,
    (err: unknown) => err,
  );
  return { error, argvs: await h.lastArgvs() };
}
const answered = async (name: string): Promise<Scenario> => ({
  steps: [{ copyArgFile: "--cookies", as: "seen" }, { stdout: await fixture(name) }],
});
const yes = (id: string) => useCookies(h.ctx, COOKIES_KEY, user.userId, { kind: "request", id });
const downloads = () =>
  testDb.db.selectFrom("downloads").selectAll().where("user_id", "=", user.userId).execute();

describe("a pasted link and saved cookies", () => {
  it("tells the person's pages when it fails, or starts to wait", async () => {
    const bus = await busFor(testDb.db);
    try {
      // Someone without any cookies: the Downloads page lists it all the same.
      const other = await signedIn(testDb.db, { username: `pc${String(++n)}` });
      const theirs = async () => {
        const id = await pasted();
        await testDb.db
          .updateTable("download_requests")
          .set({ user_id: other.userId })
          .where("id", "=", id)
          .execute();
        return id;
      };
      const told = { kind: "requests", userId: other.userId };
      const failing = nextMessage(bus, "uroboros_downloads");
      await look(await theirs(), WALL);
      expect(JSON.parse(await failing)).toEqual(told);
      await holdSite(testDb.db, "youtube.com", "site", 3_600_000);
      const waiting = nextMessage(bus, "uroboros_downloads");
      const id = await theirs();
      await look(id, WALL);
      expect(await load(id)).toMatchObject({ state: "probing", error_kind: "rate_limited" });
      expect(JSON.parse(await waiting)).toEqual(told);
    } finally {
      await testDb.db.deleteFrom("site_cooldowns").execute();
      await bus.close();
    }
  });

  it("is looked at without them, and offered them when that fails", async () => {
    const id = await pasted();
    const { argvs } = await look(id, WALL);
    expect(argvs.flat()).not.toContain("--cookies");
    const row = await load(id);
    expect(row).toMatchObject({ state: "failed", error_kind: "age_restricted" });
    expect(row.cookies_offered_at).not.toBeNull();
  });

  it("is looked at again with them at a yes, and so is its one video", async () => {
    const id = await pasted();
    await look(id, WALL);
    await yes(id);
    expect(await load(id)).toMatchObject({ state: "probing", cookies_offered_at: null });
    expect((await liveJobs(testDb.db, "probe")).map((j) => j.key)).toContain(`probe|${id}`);
    await look(id, await answered("probe-video.json"));
    expect(await h.lastCopied("seen")).toBe(cookiesText("youtube.com"));
    expect(await load(id)).toMatchObject({ state: "queued" });
    const [d] = await downloads();
    expect(d?.cookies_ok_at).not.toBeNull();
    expect(d?.profile_revision).toContain(user.userId);
  });

  it("has another site's for none of it: the video it leads to asks for its own", async () => {
    // An article whose video is YouTube's, and cookies saved for both.
    await haveCookies(testDb.db, user.userId, "news.example");
    const id = await pasted("https://news.example/story");
    await look(id, WALL);
    await yes(id);
    await look(id, await answered("probe-video.json"));
    expect(await h.lastCopied("seen")).toBe(cookiesText("news.example"));
    const [d] = await downloads();
    expect(d?.url).toContain("youtube.com");
    expect(d).toMatchObject({ cookies_ok_at: null });
    expect(d?.profile_revision).not.toContain(user.userId);
  });

  it("takes its toast down, and tells the pages, once it has become a download by itself", async () => {
    await holdSite(testDb.db, "youtube.com", "site", 3_600_000);
    const id = await pasted();
    await look(id, WALL);
    expect((await load(id)).cookies_offered_at).not.toBeNull();
    await testDb.db.deleteFrom("site_cooldowns").execute();
    const bus = await busFor(testDb.db);
    try {
      const heard: string[] = [];
      bus.on("uroboros_downloads", (m) => heard.push(m));
      await look(id, { steps: [{ stdout: await fixture("probe-video.json") }] });
      expect(await load(id)).toMatchObject({ state: "queued", cookies_offered_at: null });
      await eventually(() => {
        const events = heard.map((m) => JSON.parse(m) as { kind: string });
        expect(events.some((e) => e.kind === "requests")).toBe(true);
        return Promise.resolve();
      });
    } finally {
      await bus.close();
    }
  });

  it("refuses a yes while its last look is still ending, rather than leave it with no job", async () => {
    const id = await pasted();
    await look(id, WALL);
    await h.queues.probe.add("probe", { requestId: id }, { key: `probe|${id}` });
    await testDb.db
      .updateTable("jobs")
      .set({
        state: "running",
        locked_by: randomUUID(),
        locked_until: new Date(Date.now() + 60_000),
      })
      .where("key", "=", `probe|${id}`)
      .execute();
    await expect(yes(id)).rejects.toThrow(/still being looked at/);
    expect(await load(id)).toMatchObject({ state: "failed" });
    await testDb.db.deleteFrom("jobs").where("key", "=", `probe|${id}`).execute();
    await yes(id);
    expect(await load(id)).toMatchObject({ state: "probing" });
  });

  it("lists a playlist with them, which leaves its videos for the person to decide", async () => {
    const id = await pasted("https://www.youtube.com/playlist?list=x");
    await look(id, WALL);
    await yes(id);
    await look(id, await answered("probe-playlist.json"));
    const row = await load(id);
    expect(row.state).toBe("choosing");
    expect(row.cookies_ok_at).not.toBeNull();
    expect(await downloads()).toEqual([]);
  });

  it("says so in the bell when it fails with them too, and asks no second time", async () => {
    const id = await pasted();
    await look(id, WALL);
    // The page they are on said that it failed: only what they answered is news later.
    expect(await listedNotices(testDb.db, user.userId)).toEqual([]);
    await yes(id);
    await look(id, WALL);
    const row = await load(id);
    expect(row).toMatchObject({ state: "failed", cookies_offered_at: null });
    // It was tried with them, which the page says; nothing looks at a failed link again by itself.
    expect(row.cookies_ok_at).not.toBeNull();
    expect(await listedNotices(testDb.db, user.userId)).toEqual([
      expect.objectContaining({
        title: "Failed with your cookies too: https://www.youtube.com/watch?v=aqz-KE-bpKQ",
        path: "/downloads",
      }),
    ]);
  });

  it("has none when it is pasted afresh", async () => {
    await look(await pasted(), WALL);
    const again = await pasted();
    expect((await look(again, WALL)).argvs.flat()).not.toContain("--cookies");
  });

  it("never has them for a search, or a live link looked at again and again", async () => {
    for (const as of [
      { intent: "search" },
      { state: "waiting", live_since: new Date() },
    ] as const) {
      const id = await pasted();
      await testDb.db
        .updateTable("download_requests")
        .set({ ...as, cookies_ok_at: new Date() })
        .where("id", "=", id)
        .execute();
      const { argvs } = await look(id, await answered("probe-playlist.json"));
      expect(argvs.length).toBeGreaterThan(0);
      expect(argvs.flat()).not.toContain("--cookies");
    }
  });

  it("ends the yes once it waits for a broadcast to end, which is looked at without them", async () => {
    const id = await pasted("https://kick.com/somebody");
    await haveCookies(testDb.db, user.userId, "kick.com");
    await look(id, WALL);
    await yes(id);
    // As one from while it waited out a rate limit would be.
    await testDb.db
      .updateTable("download_requests")
      .set({ cookies_offered_at: new Date() })
      .where("id", "=", id)
      .execute();
    const live = {
      ...(JSON.parse(await fixture("probe-video.json")) as object),
      extractor_key: "Kick",
      webpage_url: "https://kick.com/somebody",
      live_status: "is_live",
    };
    const { argvs } = await look(id, {
      steps: [{ stdout: JSON.stringify(live) }],
      variants: [
        {
          whenArg: "--live-from-start",
          steps: [
            {
              stderr:
                "ERROR: [kick:live] 1: --live-from-start is passed, but there are no formats that can be downloaded from the start. If you want to download from the current time, use --no-live-from-start\n",
            },
          ],
          exitCode: 1,
        },
      ],
    });
    expect(argvs.flat()).toContain("--cookies");
    expect(await load(id)).toMatchObject({
      state: "waiting",
      cookies_ok_at: null,
      cookies_offered_at: null,
    });
  });

  it("ends the yes when its cookies were removed before the look, and never uses later ones", async () => {
    const id = await pasted();
    await look(id, WALL);
    await yes(id);
    await deleteCookies(testDb.db, user.userId, "youtube.com");
    await holdSite(testDb.db, "youtube.com", "site", 3_600_000);
    await look(id, WALL);
    expect(await load(id)).toMatchObject({ state: "probing", cookies_ok_at: null });
    await haveCookies(testDb.db, user.userId, "youtube.com");
    await testDb.db.deleteFrom("site_cooldowns").execute();
    const { argvs } = await look(id, WALL);
    expect(argvs.length).toBeGreaterThan(0);
    expect(argvs.flat()).not.toContain("--cookies");
  });

  it("takes its toast down when it fails in a way they can't help", async () => {
    await holdSite(testDb.db, "youtube.com", "site", 3_600_000);
    const id = await pasted();
    await look(id, WALL);
    expect((await load(id)).cookies_offered_at).not.toBeNull();
    await testDb.db.deleteFrom("site_cooldowns").execute();
    await look(id, {
      steps: [
        {
          stderr:
            "ERROR: [youtube] x: The uploader has not made this video available in your country\n",
        },
      ],
      exitCode: 1,
    });
    expect(await load(id)).toMatchObject({
      state: "failed",
      error_kind: "geo_blocked",
      cookies_offered_at: null,
    });
  });

  it("goes on at once with them while the site limits the server", async () => {
    await holdSite(testDb.db, "youtube.com", "site", 3_600_000);
    const id = await pasted();
    expect((await look(id, WALL)).argvs).toEqual([]);
    const waiting = await load(id);
    expect(waiting).toMatchObject({ state: "probing", error_kind: "rate_limited" });
    expect(waiting.cookies_offered_at).not.toBeNull();
    await yes(id);
    expect(await load(id)).toMatchObject({ error_kind: null, retry_at: null });
    await look(id, await answered("probe-video.json"));
    expect(await load(id)).toMatchObject({ state: "queued" });
  });

  it("waits again without them when the account is limited too, and fails when only it is", async () => {
    await holdSite(testDb.db, "youtube.com", "site", 3_600_000);
    const id = await pasted();
    await look(id, WALL);
    await yes(id);
    const bus = await busFor(testDb.db);
    try {
      const heard = nextMessage(bus, "uroboros_downloads");
      expect((await look(id, LIMITED)).error).not.toBeNull();
      // Their pages have it looked at with cookies until they are told.
      expect(JSON.parse(await heard)).toEqual({ kind: "requests", userId: user.userId });
    } finally {
      await bus.close();
    }
    expect(await load(id)).toMatchObject({
      state: "probing",
      error_kind: "rate_limited",
      cookies_ok_at: null,
      cookies_offered_at: null,
    });
    expect((await load(id)).retry_at).not.toBeNull();
    await testDb.db.deleteFrom("site_cooldowns").execute();
    const other = await pasted();
    await look(other, WALL);
    await yes(other);
    expect((await look(other, LIMITED)).error).toBeNull();
    expect(await load(other)).toMatchObject({ state: "failed", error_kind: "rate_limited" });
    expect(await testDb.db.selectFrom("site_cooldowns").selectAll().execute()).toEqual([]);
  });
});
