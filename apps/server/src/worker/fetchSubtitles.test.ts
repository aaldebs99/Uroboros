import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fixture, readWhenWritten, type Scenario, type Step } from "@uroboros/ytdlp/testing";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { seededDefault } from "../../test/downloads.ts";
import { listedNotices } from "../../test/notices.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { queueDownload } from "../downloads/dispatch.ts";
import { argsOf } from "../downloads/profiles.ts";
import type { FetchJob } from "../downloads/queues.ts";
import { createCancelRegistry, fetchProcessor } from "./fetch.ts";

/**
 * A fetch's subtitles (docs/library.md "Subtitles and chapters"): asked for apart from the media,
 * once it is in, from the details its run wrote: the profile's languages, the video's own
 * subtitles first, else the captions of what is spoken, never a machine translation.
 */

let testDb: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let n = 0;

beforeAll(async () => {
  testDb = await TestDb.create();
  h = await workerHarness(testDb.db, 1);
});
afterAll(async () => {
  await h.close();
  await testDb.close();
});

const user = (): Promise<SignedIn> => signedIn(testDb.db, { username: `fs${String(++n)}` });

const ENGLISH = { en: [{ ext: "vtt", url: "https://x.example/en.vtt", name: "English" }] };
const CAPTION = "WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nwelcome to the clip\n";

/**
 * The recorded download of the clip with `info` as its details, plus a thumbnail beside it; and
 * the subtitle run that loads them (`subtitles`, in its own folder).
 */
async function downloadScenario(
  info: Record<string, unknown> | null = null,
  subtitles: Step[] = [],
): Promise<Scenario> {
  const transcript = JSON.parse(await fixture("download-clip.json")) as {
    stdout: string;
    stderr: string;
  };
  const details = info === null ? await fixture("info-clip.json") : JSON.stringify(info);
  return {
    steps: [
      { writeFile: "clip.mp4", content: "media bytes" },
      { writeFile: "clip.jpg", content: "jpeg" },
      { writeFile: "clip.info.json", content: details },
      { stdout: transcript.stdout },
      { stderr: transcript.stderr },
    ],
    variants: [{ whenArg: "--load-info-json", steps: subtitles }],
  };
}

/** The clip's details, edited. */
async function clipInfo(edit: (raw: Record<string, unknown>) => void) {
  const raw = JSON.parse(await fixture("info-clip.json")) as Record<string, unknown>;
  edit(raw);
  return raw;
}

/** Queues `videoId` for each user and returns the fetch job a dispatch would add. */
async function queued(videoId: string, users: SignedIn[]): Promise<FetchJob> {
  const profile = await seededDefault(testDb.db);
  for (const u of users) {
    await testDb.db.transaction().execute((tx) =>
      queueDownload(tx, {
        userId: u.userId,
        requestId: null,
        extractor: "Generic",
        videoId,
        url: `http://127.0.0.1:18765/${videoId}.mp4`,
        title: videoId,
        profile,
      }),
    );
  }
  const row = await testDb.db
    .selectFrom("downloads")
    .select("fetch_key")
    .where("video_id", "=", videoId)
    .executeTakeFirstOrThrow();
  return {
    fetchKey: row.fetch_key,
    extractor: "generic",
    videoId,
    url: `http://127.0.0.1:18765/${videoId}.mp4`,
    profileId: profile.id,
    profileName: profile.name,
    revision: profile.revision,
    args: argsOf(profile),
  };
}

const job = (data: FetchJob, attemptsMade = 0) => ({
  id: data.fetchKey,
  data,
  attemptsMade,
  opts: { attempts: 3 },
});

const states = (videoId: string) =>
  testDb.db
    .selectFrom("downloads")
    .select(["user_id", "state", "error_kind", "attempts", "stderr_tail"])
    .where("video_id", "=", videoId)
    .execute();

const subtitlesOf = (videoId: string) =>
  testDb.db
    .selectFrom("subtitles as s")
    .innerJoin("media as m", "m.id", "s.media_id")
    .select(["s.lang", "s.automatic", "s.storage_key", "s.size_bytes", "s.indexed_at"])
    .where("m.video_id", "=", videoId)
    .execute();

/** Subtitle flags among a run's arguments. */
const subtitleFlags = (argv: readonly string[]) =>
  argv.filter((a) => a.startsWith("--") && /sub|load-info/.test(a));

describe("subtitles and chapters", () => {
  it("stores the video's own subtitles, fetched apart from the media, and copies the chapters", async () => {
    const u = await user();
    const data = await queued("subs-1", [u]);
    const info = await clipInfo((raw) => {
      raw.chapters = [
        { start_time: 0, end_time: 10, title: "Intro" },
        { start_time: 10, end_time: 30, title: "Main" },
      ];
      raw.subtitles = ENGLISH;
    });
    const scenario = await downloadScenario(info, [{ writeFile: "clip.en.vtt", content: CAPTION }]);
    await fetchProcessor(await h.deps(scenario), createCancelRegistry())(job(data));
    const media = await testDb.db
      .selectFrom("media")
      .select(["id", "chapters", "thumbnail_bytes", "info_bytes"])
      .where("video_id", "=", "subs-1")
      .executeTakeFirstOrThrow();
    expect(media.chapters).toEqual([
      { start: 0, end: 10, title: "Intro" },
      { start: 10, end: 30, title: "Main" },
    ]);
    // The sidecars' sizes are recorded as they are stored (docs/library.md "Stats").
    expect(media.thumbnail_bytes).toBe(String("jpeg".length));
    expect(media.info_bytes).toBe(String(Buffer.byteLength(JSON.stringify(info))));
    const subs = await subtitlesOf("subs-1");
    expect(subs).toEqual([expect.objectContaining({ lang: "en", automatic: false })]);
    // Its size is recorded as it is stored (docs/library.md "Stats").
    expect(Number(subs[0]?.size_bytes)).toBeGreaterThan(0);
    await expect(readdir(join(h.root, subs[0]?.storage_key ?? "", ".."))).resolves.toContain(
      subs[0]?.storage_key.split("/").at(-1),
    );
    const [media_run, subtitle_run, ...more] = await h.lastArgvs();
    expect(more).toEqual([]);
    expect(subtitleFlags(media_run ?? [])).toEqual([]);
    expect(subtitleFlags(subtitle_run ?? [])).toEqual([
      "--write-subs",
      "--sub-langs=en",
      "--convert-subs=vtt",
      "--load-info-json",
    ]);
    // Their captions are searchable at once.
    const segments = await testDb.db
      .selectFrom("caption_segments")
      .select(["start_s", "text"])
      .where("media_id", "=", media.id)
      .execute();
    expect(segments).toEqual([{ start_s: 1.5, text: "welcome to the clip" }]);
    expect(subs[0]?.indexed_at).not.toBeNull();
  });

  it("takes a dubbed video's captions of what is spoken, never a translation", async () => {
    const u = await user();
    const data = await queued("subdub-1", [u]);
    const dubbed = JSON.parse(await fixture("info-dubbed.json")) as Record<string, unknown>;
    const scenario = await downloadScenario(dubbed, [
      { writeFile: "dub.en-orig.vtt", content: CAPTION },
    ]);
    await fetchProcessor(await h.deps(scenario), createCancelRegistry())(job(data));
    expect((await states("subdub-1"))[0]?.state).toBe("done");
    const argv = (await h.lastArgvs())[1] ?? [];
    expect(subtitleFlags(argv)).toEqual([
      "--write-auto-subs",
      "--sub-langs=en-orig",
      "--convert-subs=vtt",
      "--load-info-json",
    ]);
    // Stored under its language: it is that language's automatic captions.
    expect(await subtitlesOf("subdub-1")).toEqual([
      expect.objectContaining({ lang: "en", automatic: true }),
    ]);
  });

  it("asks for none when the profile turns subtitles off", async () => {
    const u = await user();
    const data = await queued("suboff-1", [u]);
    data.args = {
      ...data.args,
      subtitles: { enabled: false, languages: ["en"], automatic: true },
    };
    const scenario = await downloadScenario(await clipInfo((raw) => (raw.subtitles = ENGLISH)));
    await fetchProcessor(await h.deps(scenario), createCancelRegistry())(job(data));
    expect((await states("suboff-1"))[0]?.state).toBe("done");
    expect(await h.lastArgvs()).toHaveLength(1);
    expect(await subtitlesOf("suboff-1")).toEqual([]);
  });

  it("asks only for the languages the video lacks", async () => {
    const u = await user();
    const data = await queued("subhave-1", [u]);
    const media = await testDb.db
      .insertInto("media")
      .values({ extractor: "generic", video_id: "subhave-1" })
      .returning("id")
      .executeTakeFirstOrThrow();
    await testDb.db
      .insertInto("subtitles")
      .values({ media_id: media.id, lang: "en-GB", storage_key: `held/${media.id}/en-GB.vtt` })
      .execute();
    const scenario = await downloadScenario(await clipInfo((raw) => (raw.subtitles = ENGLISH)));
    await fetchProcessor(await h.deps(scenario), createCancelRegistry())(job(data));
    expect((await states("subhave-1"))[0]?.state).toBe("done");
    expect(await h.lastArgvs()).toHaveLength(1);
  });

  it("stores the video without them when the site refuses a subtitle, holding nothing", async () => {
    const u = await user();
    const data = await queued("sub403-1", [u]);
    const scenario = await downloadScenario(await clipInfo((raw) => (raw.subtitles = ENGLISH)), [
      {
        stderr: "WARNING: Unable to download video subtitles for 'en': HTTP Error 403: Forbidden\n",
      },
    ]);
    await fetchProcessor(await h.deps(scenario), createCancelRegistry())(job(data));
    expect((await states("sub403-1"))[0]?.state).toBe("done");
    expect(await subtitlesOf("sub403-1")).toEqual([]);
    // Not a rate limit: nothing is held for later (fetchRateLimit.test.ts has the 429).
    expect(await testDb.db.selectFrom("site_cooldowns").select("site").execute()).toEqual([]);
    expect(
      await testDb.db.selectFrom("jobs").select("id").where("name", "=", "subtitles").execute(),
    ).toEqual([]);
  });

  it("stores the video when a shutdown cuts its subtitles short, leaving them to their job", async () => {
    const u = await user();
    const data = await queued("subcut-1", [u]);
    const started = join(h.workDir, `subcut-${randomUUID()}`);
    const scenario = await downloadScenario(await clipInfo((raw) => (raw.subtitles = ENGLISH)), [
      { writeFile: started, content: "asking" },
      { hang: true },
    ]);
    const cancels = createCancelRegistry();
    const running = fetchProcessor(await h.deps(scenario), cancels)(job(data));
    await readWhenWritten(started);
    cancels.abortAll();
    // The video was in: no second download for it on another replica.
    await running;
    expect((await states("subcut-1"))[0]?.state).toBe("done");
    const later = await testDb.db
      .selectFrom("jobs")
      .select("data")
      .where("name", "=", "subtitles")
      .where(sql<boolean>`data->>'url' = ${data.url}`)
      .execute();
    expect(later).toHaveLength(1);
    expect(later[0]?.data).toMatchObject({ subtitles: { languages: ["en"], automatic: true } });
    // No site is limiting them, so nobody is told one is.
    expect(await listedNotices(testDb.db, u.userId)).toEqual([]);
  });

  it("still succeeds when a subtitle cannot be stored", async () => {
    const u = await user();
    const data = await queued("subfail-1", [u]);
    const scenario = await downloadScenario(await clipInfo((raw) => (raw.subtitles = ENGLISH)), [
      { writeFile: "clip.en.vtt", content: CAPTION },
    ]);
    const deps = await h.deps(scenario);
    // The store refuses every subtitle.
    const put = deps.store.put.bind(deps.store);
    deps.store.put = (key, path, type) =>
      key.includes("/subs/") ? Promise.reject(new Error("disk full")) : put(key, path, type);
    await fetchProcessor(deps, createCancelRegistry())(job(data));
    expect((await states("subfail-1"))[0]?.state).toBe("done");
    expect(await subtitlesOf("subfail-1")).toEqual([]);
  });

  it("still fails a download whose video fails, and asks for no subtitles", async () => {
    const u = await user();
    const data = await queued("sub-unavailable-1", [u]);
    const scenario: Scenario = {
      steps: [{ stderr: "ERROR: [generic] sub-unavailable-1: Video unavailable\n" }],
      exitCode: 1,
    };
    await expect(
      fetchProcessor(await h.deps(scenario), createCancelRegistry())(job(data)),
    ).rejects.toThrow();
    const runs = await h.lastArgvs();
    expect(runs).toHaveLength(1);
    expect(subtitleFlags(runs[0] ?? [])).toEqual([]);
  });

  it("still succeeds with no subtitles and no chapters", async () => {
    const u = await user();
    const data = await queued("nosubs-1", [u]);
    await fetchProcessor(await h.deps(await downloadScenario()), createCancelRegistry())(job(data));
    expect((await states("nosubs-1"))[0]?.state).toBe("done");
    // Nothing the profile wants: no subtitle run at all.
    expect(await h.lastArgvs()).toHaveLength(1);
  });
});
