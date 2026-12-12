import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { YtDlpError } from "./errors.ts";
import { fetchInfoFile } from "./infoFile.ts";
import { FakeRun, fixture, type Scenario } from "./testFake.ts";

const runs: FakeRun[] = [];

async function fake(scenario: Scenario): Promise<FakeRun> {
  const run = await FakeRun.create(scenario);
  runs.push(run);
  return run;
}

afterEach(async () => {
  await Promise.all(runs.splice(0).map((run) => run.close()));
});

const URL = "http://127.0.0.1:18765/clip.mp4";

describe("fetchInfoFile", () => {
  it("asks for the video's details alone, and returns the info yt-dlp wrote", async () => {
    const run = await fake({
      steps: [{ writeFile: "clip.info.json", content: await fixture("info-clip.json") }],
    });
    const result = await fetchInfoFile(URL, {
      ...run.options,
      workDir: run.workDir,
      extraArgs: ["--sleep-requests=0.75"],
    });
    expect(result.infoJsonPath).toBe(join(run.workDir, "clip.info.json"));
    expect(result.info.title).toBeTruthy();
    const argv = await run.argv();
    expect(argv).toEqual(
      expect.arrayContaining(["--skip-download", "--write-info-json", "--sleep-requests=0.75"]),
    );
    expect(argv.join(" ")).not.toContain("subs");
    expect(argv.at(-1)).toBe(URL);
  });

  it("writes the video's thumbnail beside its details when asked", async () => {
    const run = await fake({
      steps: [
        { writeFile: "clip.info.json", content: await fixture("info-clip.json") },
        { writeFile: "clip.jpg", content: "jpeg" },
      ],
    });
    const result = await fetchInfoFile(URL, {
      ...run.options,
      workDir: run.workDir,
      thumbnail: true,
    });
    expect(result.thumbnailPath).toBe(join(run.workDir, "clip.jpg"));
    expect(await run.argv()).toEqual(
      expect.arrayContaining(["--write-thumbnail", "--convert-thumbnails", "jpg"]),
    );
  });

  it("asks for no thumbnail unless told to", async () => {
    const run = await fake({
      steps: [
        { writeFile: "clip.info.json", content: await fixture("info-clip.json") },
        { writeFile: "clip.jpg", content: "jpeg" },
      ],
    });
    const result = await fetchInfoFile(URL, { ...run.options, workDir: run.workDir });
    expect(result.thumbnailPath).toBe(null);
    expect((await run.argv()).join(" ")).not.toContain("thumbnail");
  });

  it("fails as any run does, a rate limit included", async () => {
    const run = await fake({
      steps: [{ stderr: "ERROR: [youtube] clip: HTTP Error 429: Too Many Requests\n" }],
      exitCode: 1,
    });
    const err = await fetchInfoFile(URL, { ...run.options, workDir: run.workDir }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(YtDlpError);
    expect((err as YtDlpError).kind).toBe("rate_limited");
  });

  it("fails as unreadable output when yt-dlp wrote no info", async () => {
    const run = await fake({ steps: [] });
    const err = await fetchInfoFile(URL, { ...run.options, workDir: run.workDir }).catch(
      (e: unknown) => e,
    );
    expect((err as YtDlpError).kind).toBe("invalid_output");
  });
});
