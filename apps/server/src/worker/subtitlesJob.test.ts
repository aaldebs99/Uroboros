import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fixture, type Scenario } from "@uroboros/ytdlp/testing";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { seedEntry } from "../../test/library.ts";
import { listedNotices } from "../../test/notices.ts";
import { holdSite, loggedLimits } from "../../test/rateLimits.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import type { SubtitlesJob } from "../downloads/queues.ts";
import { activeCooldown } from "../downloads/rateLimits.ts";
import { RequeueError } from "../jobs/errors.ts";
import { DEFAULT_SUBTITLE_CHOICE, fetchPicked } from "./subtitleStep.ts";
import { queueHeldSubtitles, subtitlesProcessor } from "./subtitlesJob.ts";

let testDb: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let alice: SignedIn;
let n = 0;

beforeAll(async () => {
  testDb = await TestDb.create();
  h = await workerHarness(testDb.db, 1);
  alice = await signedIn(testDb.db, { username: "sjalice" });
});
afterAll(async () => {
  await h.close();
  await testDb.close();
});

/** A video in Alice's library whose subtitles a rate limit held back, on `site`. */
async function held(site: string): Promise<SubtitlesJob> {
  const videoId = `sj-${String(++n)}`;
  const e = await seedEntry(testDb.db, alice.userId, { videoId, title: `Held ${videoId}` });
  return {
    mediaId: e.mediaId,
    renditionId: e.renditionId,
    url: `http://${site}/${videoId}`,
    userId: alice.userId,
  };
}

const HELD_BACK = "WEBVTT\n\n00:00:02.000 --> 00:00:04.000\nheld back until now\n";

/**
 * yt-dlp writing the clip's details, listing `subtitles` (English, unless given), when asked for
 * them; and the run that loads them answering with `answer` (an English subtitle, unless given).
 */
async function subtitlesScenario(
  edit: (info: Record<string, unknown>) => void = (info) => {
    info.subtitles = { en: [{ ext: "vtt", url: "https://x.example/en.vtt" }] };
  },
  answer: Scenario["steps"] = [{ writeFile: "clip.en.vtt", content: HELD_BACK }],
): Promise<Scenario> {
  const info = JSON.parse(await fixture("info-clip.json")) as Record<string, unknown>;
  edit(info);
  return {
    steps: [{ writeFile: "clip.info.json", content: JSON.stringify(info) }],
    variants: [{ whenArg: "--load-info-json", steps: answer }],
  };
}

/** Subtitle flags among a run's arguments. */
const subtitleFlags = (argv: readonly string[]) =>
  argv.filter((a) => a.startsWith("--") && /sub|load-info|info-json/.test(a));

const run = async (data: SubtitlesJob, scenario: Scenario) =>
  subtitlesProcessor(await h.deps(scenario))({ data });

const outcome = (p: Promise<void>) =>
  p.then(
    () => null,
    (e: unknown) => e,
  );

describe("subtitles a rate limit held back", () => {
  it("never clear a folder another run for the video still writes in", async () => {
    const data = await held("sj0.example");
    const theirs = join(h.workDir, `subtitles-${data.mediaId}`);
    await mkdir(theirs, { recursive: true });
    await writeFile(join(theirs, "clip.en.vtt"), "theirs");
    await run(data, await subtitlesScenario());
    expect(await readFile(join(theirs, "clip.en.vtt"), "utf8")).toBe("theirs");
    await rm(theirs, { recursive: true });
  });

  it("are fetched alone, stored and searchable, and the site's subtitle limit is over", async () => {
    const data = await held("sj1.example");
    await testDb.db
      .insertInto("site_cooldowns")
      .values({
        site: "sj1.example",
        scope: "subtitles",
        until: sql`now() - interval '1 second'`,
        strikes: 2,
      })
      .execute();
    await run(data, await subtitlesScenario());
    // The video's details anew, then the picked tracks from them.
    const [details, tracks, ...more] = await h.lastArgvs();
    expect(more).toEqual([]);
    expect(subtitleFlags(details ?? [])).toEqual(["--write-info-json"]);
    expect(subtitleFlags(tracks ?? [])).toEqual([
      "--write-subs",
      "--sub-langs=en",
      "--convert-subs=vtt",
      "--load-info-json",
    ]);
    const subs = await testDb.db
      .selectFrom("subtitles")
      .select(["lang", "automatic", "storage_key"])
      .where("media_id", "=", data.mediaId)
      .execute();
    expect(subs).toEqual([expect.objectContaining({ lang: "en", automatic: false })]);
    const segments = await testDb.db
      .selectFrom("caption_segments")
      .select("text")
      .where("media_id", "=", data.mediaId)
      .execute();
    expect(segments).toEqual([{ text: "held back until now" }]);
    const left = await testDb.db
      .selectFrom("site_cooldowns")
      .select("site")
      .where("site", "=", "sj1.example")
      .execute();
    expect(left).toEqual([]);
  });

  it("wait, asking nothing, while the site or its subtitles cool down", async () => {
    for (const scope of ["subtitles", "site"] as const) {
      const site = `sj2-${scope}.example`;
      const data = await held(site);
      await holdSite(testDb.db, site, scope, 600_000);
      const err = await outcome(run(data, await subtitlesScenario()));
      expect(err).toBeInstanceOf(RequeueError);
      expect((err as RequeueError).delayMs).toBeGreaterThan(590_000);
      await expect(h.runs.at(-1)?.argv()).rejects.toThrow();
    }
  });

  it("wait again when the site still limits them", async () => {
    const data = await held("sj3.example");
    const err = await outcome(
      run(
        data,
        await subtitlesScenario(undefined, [
          {
            stderr:
              "WARNING: Unable to download video subtitles for 'en': HTTP Error 429: Too Many Requests\n",
          },
        ]),
      ),
    );
    expect(err).toBeInstanceOf(RequeueError);
    expect(await activeCooldown(testDb.db, "sj3.example", "subtitles")).not.toBeNull();
    expect(await activeCooldown(testDb.db, "sj3.example", "site")).toBeNull();
    // Logged with the video; it is in the library already, so nobody is told it waits.
    expect(await loggedLimits(testDb.db, "sj3.example")).toEqual([
      expect.objectContaining({
        scope: "subtitles",
        source: "subtitles",
        message: "Unable to download video subtitles for 'en': HTTP Error 429: Too Many Requests",
        url: data.url,
        title: `Held sj-${String(n)}`,
        media_id: data.mediaId,
      }),
    ]);
    expect(await listedNotices(testDb.db, alice.userId)).toEqual([]);
  });

  it("wait out the whole site's cooldown when it refuses the video's page", async () => {
    const data = await held("sj5.example");
    const err = await outcome(
      run(data, {
        steps: [{ stderr: "ERROR: [generic] x: HTTP Error 429: Too Many Requests\n" }],
        exitCode: 1,
      }),
    );
    expect(err).toBeInstanceOf(RequeueError);
    expect(await activeCooldown(testDb.db, "sj5.example", "site")).not.toBeNull();
    expect(await activeCooldown(testDb.db, "sj5.example", "subtitles")).toBeNull();
  });

  it("fetch the languages the fetch's profile chose", async () => {
    const data = {
      ...(await held("sj6.example")),
      subtitles: { languages: ["de"], automatic: false },
      pacing: ["--sleep-subtitles=5"],
    };
    const scenario = await subtitlesScenario(
      (info) => {
        info.subtitles = {
          en: [{ ext: "vtt", url: "https://x.example/en.vtt" }],
          de: [{ ext: "vtt", url: "https://x.example/de.vtt" }],
        };
      },
      [{ writeFile: "clip.de.vtt", content: HELD_BACK }],
    );
    await run(data, scenario);
    const tracks = (await h.lastArgvs())[1] ?? [];
    expect(tracks).toEqual(
      expect.arrayContaining(["--write-subs", "--sub-langs=de", "--sleep-subtitles=5"]),
    );
    expect(tracks).not.toContain("--write-auto-subs");
    const subs = await testDb.db
      .selectFrom("subtitles")
      .select("lang")
      .where("media_id", "=", data.mediaId)
      .execute();
    expect(subs).toEqual([{ lang: "de" }]);
  });

  it("from before profiles had subtitles fetch English, the captions of what is spoken", async () => {
    const data = await held("sj7.example");
    const dubbed = JSON.parse(await fixture("info-dubbed.json")) as Record<string, unknown>;
    const scenario = await subtitlesScenario(
      (info) => {
        info.subtitles = dubbed.subtitles;
        info.automatic_captions = dubbed.automatic_captions;
      },
      [{ writeFile: "clip.en-orig.vtt", content: HELD_BACK }],
    );
    await run(data, scenario);
    expect((await h.lastArgvs())[1]).toEqual(
      expect.arrayContaining(["--write-auto-subs", "--sub-langs=en-orig"]),
    );
    const subs = await testDb.db
      .selectFrom("subtitles")
      .select(["lang", "automatic"])
      .where("media_id", "=", data.mediaId)
      .execute();
    expect(subs).toEqual([{ lang: "en", automatic: true }]);
  });

  it("ask for nothing the video has already", async () => {
    const data = await held("sj8.example");
    await testDb.db
      .insertInto("subtitles")
      .values({ media_id: data.mediaId, lang: "en", storage_key: `held/${data.mediaId}/en.vtt` })
      .execute();
    await run(data, await subtitlesScenario());
    expect(await h.lastArgvs()).toHaveLength(1);
  });

  it("wait for each profile's languages apart: one job per choice, however often it is asked for", async () => {
    const data = await held("sj9.example");
    const until = new Date(Date.now() + 60_000);
    const deps = await h.deps({ steps: [] });
    const german = { ...data, subtitles: { languages: ["de"], automatic: false } };
    await queueHeldSubtitles(deps, german, until);
    await queueHeldSubtitles(
      deps,
      { ...data, subtitles: { languages: ["en"], automatic: true } },
      until,
    );
    await queueHeldSubtitles(deps, german, until);
    const jobs = await testDb.db
      .selectFrom("jobs")
      .select("data")
      .where("name", "=", "subtitles")
      .where(sql<boolean>`data->>'mediaId' = ${data.mediaId}`)
      .execute();
    expect(jobs.map((j) => (j.data as SubtitlesJob).subtitles?.languages).sort()).toEqual([
      ["de"],
      ["en"],
    ]);
  });

  it("give up on a video's details that never come, rather than hold a slot", async () => {
    const data = await held("sj10.example");
    const deps = await h.deps({ steps: [{ hang: true }] });
    const scratch = join(h.workDir, `sj10-${randomUUID()}`);
    await mkdir(scratch, { recursive: true });
    const got = await fetchPicked(deps, {
      url: data.url,
      info: null,
      infoJsonPath: null,
      choice: DEFAULT_SUBTITLE_CHOICE,
      have: [],
      dir: scratch,
      signIn: { logins: [] },
      pacing: [],
      infoTimeoutMs: 300,
    });
    expect(got.failure?.kind).toBe("timed_out");
    await rm(scratch, { recursive: true });
  });

  it("are dropped with the video", async () => {
    const data = { ...(await held("sj4.example")), renditionId: randomUUID() };
    await run(data, await subtitlesScenario());
    await expect(h.runs.at(-1)?.argv()).rejects.toThrow();
  });
});
