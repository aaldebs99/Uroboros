import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { YtDlpError } from "./errors.ts";
import type { SubtitlePick } from "./subtitlePicks.ts";
import { fetchSubtitleTracks } from "./subtitleTracks.ts";
import { FakeRun, fixture, type Scenario } from "./testFake.ts";

/**
 * A fetch's subtitles, asked for apart from its media (docs/library.md "Subtitles and chapters"):
 * yt-dlp loads the details the fetch wrote, cut down to the picked tracks, and asks the site for
 * those tracks alone, never for its pages again.
 */

const runs: FakeRun[] = [];

async function fake(scenario: Scenario): Promise<FakeRun> {
  const run = await FakeRun.create(scenario);
  runs.push(run);
  return run;
}

afterEach(async () => {
  await Promise.all(runs.splice(0).map((run) => run.close()));
});

const EN_ORIG: SubtitlePick = { key: "en-orig", lang: "en", automatic: true };
const UK_ORIG: SubtitlePick = { key: "uk-orig", lang: "uk", automatic: true };
const SAVED = { copyArgFile: "--load-info-json", as: "loaded.json" };

/** The fetch's info.json, as its media run left it in the scratch folder. */
async function infoIn(run: FakeRun, edit?: (raw: Record<string, unknown>) => void) {
  const raw = JSON.parse(await fixture("info-dubbed.json")) as Record<string, unknown>;
  edit?.(raw);
  const path = join(run.dir, "dub.info.json");
  await writeFile(path, JSON.stringify(raw));
  return path;
}

describe("fetchSubtitleTracks", () => {
  it("asks for the picked tracks from the details it loads, not from the site's pages", async () => {
    const run = await fake({
      steps: [SAVED, { writeFile: "dub.en-orig.vtt", content: "WEBVTT\n" }],
    });
    const got = await fetchSubtitleTracks(await infoIn(run), [EN_ORIG], {
      ...run.options,
      outDir: run.workDir,
    });
    expect(got).toEqual({
      tracks: [{ ...EN_ORIG, path: join(run.workDir, "dub.en-orig.vtt") }],
      failure: null,
    });
    const argv = await run.argv();
    expect(argv).toEqual(
      expect.arrayContaining([
        "--ignore-errors",
        "--skip-download",
        "--write-auto-subs",
        "--sub-langs=en-orig",
        "--convert-subs=vtt",
      ]),
    );
    expect(argv).not.toContain("--write-subs");
    expect(argv).not.toContain("--");
    expect(argv.at(-2)).toBe("--load-info-json");
  });

  it("loads a copy without the page's address, so a failure can't send yt-dlp back to it", async () => {
    const run = await fake({ steps: [SAVED] });
    await fetchSubtitleTracks(await infoIn(run), [EN_ORIG], {
      ...run.options,
      outDir: run.workDir,
    });
    const loaded = JSON.parse((await run.copied("loaded.json")) ?? "{}") as Record<string, unknown>;
    expect(loaded.webpage_url).toBeUndefined();
    expect(loaded.original_url).toBeUndefined();
    expect(loaded.subtitles).toEqual({});
    const captions = loaded.automatic_captions as Record<string, { impersonate?: boolean }[]>;
    expect(Object.keys(captions)).toEqual(["en-orig"]);
    // yt-dlp asks YouTube for captions as a browser would: the copy keeps what tells it to.
    expect(captions["en-orig"]?.every((t) => t.impersonate === true)).toBe(true);
    expect(loaded.formats).toHaveLength(1);
  });

  it("asks for the video's own subtitles and automatic captions together when both are picked", async () => {
    const run = await fake({ steps: [] });
    const path = await infoIn(run, (raw) => {
      raw.subtitles = {
        en: [{ ext: "vtt", url: "https://example.test/en.vtt", name: "English" }],
      };
    });
    await fetchSubtitleTracks(path, [{ key: "en", lang: "en", automatic: false }, UK_ORIG], {
      ...run.options,
      outDir: run.workDir,
    });
    const argv = await run.argv();
    expect(argv).toEqual(
      expect.arrayContaining(["--write-subs", "--write-auto-subs", "--sub-langs=en,uk-orig"]),
    );
  });

  it("returns only the files it asked for", async () => {
    const run = await fake({
      steps: [
        { writeFile: "dub.en-orig.vtt", content: "WEBVTT\n" },
        { writeFile: "dub.uk.vtt", content: "WEBVTT\n" },
        { writeFile: "dub.en-orig.json3", content: "{}" },
      ],
    });
    const got = await fetchSubtitleTracks(await infoIn(run), [EN_ORIG, UK_ORIG], {
      ...run.options,
      outDir: run.workDir,
    });
    expect(got.tracks.map((t) => t.key)).toEqual(["en-orig"]);
  });

  it("keeps the tracks it got when the site limits another, and says so", async () => {
    const run = await fake({
      steps: [
        { writeFile: "dub.en-orig.vtt", content: "WEBVTT\n" },
        {
          stderr:
            "WARNING: Unable to download video subtitles for 'uk-orig': HTTP Error 429: Too Many Requests\n",
        },
      ],
    });
    const got = await fetchSubtitleTracks(await infoIn(run), [EN_ORIG, UK_ORIG], {
      ...run.options,
      outDir: run.workDir,
    });
    expect(got.tracks.map((t) => t.key)).toEqual(["en-orig"]);
    expect(got.failure).toBeInstanceOf(YtDlpError);
    expect(got.failure?.kind).toBe("rate_limited");
    expect(got.failure?.message).toBe(
      "Unable to download video subtitles for 'uk-orig': HTTP Error 429: Too Many Requests",
    );
    expect(got.failure?.stderrTail.join("\n")).toContain("Unable to download video subtitles");
  });

  it("returns a failed run as its failure", async () => {
    const run = await fake({
      steps: [{ stderr: "ERROR: unable to open for writing\n" }],
      exitCode: 1,
    });
    const got = await fetchSubtitleTracks(await infoIn(run), [EN_ORIG], {
      ...run.options,
      outDir: run.workDir,
    });
    expect(got.tracks).toEqual([]);
    expect(got.failure?.kind).toBe("unknown");
  });

  it("signs in as the fetch does, and paces caption requests as the profile asks", async () => {
    const run = await fake({ steps: [] });
    await fetchSubtitleTracks(await infoIn(run), [EN_ORIG], {
      ...run.options,
      outDir: run.workDir,
      logins: [{ site: "youtube", username: "me@example.com", password: "hunter22" }],
      pacing: ["--sleep-requests=0.75", "--sleep-interval=10", "--sleep-subtitles", "5"],
    });
    const argv = await run.argv();
    expect(argv).toContain("--netrc");
    expect(argv).toEqual(expect.arrayContaining(["--sleep-requests=0.75", "--sleep-subtitles=5"]));
    expect(argv.join(" ")).not.toContain("sleep-interval");
  });

  it("runs nothing for no picks", async () => {
    const run = await fake({ steps: [] });
    const got = await fetchSubtitleTracks(await infoIn(run), [], {
      ...run.options,
      outDir: run.workDir,
    });
    expect(got).toEqual({ tracks: [], failure: null });
    expect(await run.argvs()).toEqual([]);
  });

  it("refuses a key yt-dlp would read as a pattern", async () => {
    const run = await fake({ steps: [] });
    const err = await fetchSubtitleTracks(
      await infoIn(run),
      [{ key: "en.*", lang: "en", automatic: false }],
      { ...run.options, outDir: run.workDir },
    ).catch((e: unknown) => e);
    expect((err as YtDlpError).kind).toBe("invalid_arguments");
  });
});
