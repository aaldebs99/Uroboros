import { afterEach, describe, expect, it } from "vitest";
import { download } from "./download.ts";
import { YtDlpError } from "./errors.ts";
import type { PickedSize, ProgressEvent } from "./progress.ts";
import { FakeRun, fixture, type Scenario, type Step } from "./testFake.ts";

/**
 * A live broadcast downloaded from its start (docs/downloads.md "Live links"): yt-dlp follows it
 * to its end, saying nothing meanwhile, so the wrapper reports what has been written; a stop asks
 * yt-dlp to finish, keeping what it has.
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

const URL = "https://www.twitch.tv/somebody";
const LIVE = `[uroboros]\tsize\t"v1"\tNA\t"is_live"\n`;

/** yt-dlp finishing: the file, its info, and the line that names them. */
async function finished(): Promise<Step[]> {
  return [
    { writeFile: "v1.mp4", content: "the whole broadcast" },
    { writeFile: "v1.info.json", content: await fixture("info-clip.json") },
    { stdout: `[uroboros]\tfile\t"v1"\t"{{cwd}}/v1.mp4"\t"v1.info.json"\n` },
  ];
}

describe("a live broadcast", () => {
  it("is asked for from its start, and said to be live before it is fetched", async () => {
    const run = await fake({ steps: [{ stdout: LIVE }, ...(await finished())] });
    const sizes: PickedSize[] = [];
    const result = await download(URL, {
      ...run.options,
      workDir: run.workDir,
      format: "b",
      onSize: (size) => sizes.push(size),
    });
    expect(sizes).toEqual([{ videoId: "v1", bytes: null, live: true }]);
    expect(result.stoppedEarly).toBe(false);
    const argv = await run.argv();
    expect(argv).toContain("--live-from-start");
    expect(argv).toContain(
      "before_dl:[uroboros]\tsize\t%(id)j\t%(filesize,filesize_approx)j\t%(live_status)j",
    );
  });

  it("reports what it has written as it records, since yt-dlp says nothing until the end", async () => {
    const run = await fake({
      steps: [
        { stdout: LIVE },
        { writeFile: "v1.mp4.part", content: "x".repeat(10) },
        { sleepMs: 250 },
        { writeFile: "v1.mp4.part", content: "x".repeat(30) },
        { sleepMs: 250 },
        ...(await finished()),
      ],
    });
    const events: ProgressEvent[] = [];
    await download(URL, {
      ...run.options,
      workDir: run.workDir,
      format: "b",
      recordingEveryMs: 50,
      onProgress: (event) => events.push(event),
    });
    const recording = events.filter((e) => e.phase === "recording");
    expect(recording.length).toBeGreaterThan(2);
    expect(recording.every((e) => e.videoId === "v1" && e.state === "running")).toBe(true);
    const bytes = recording.map((e) => e.downloadedBytes ?? 0);
    expect(bytes.some((b) => b >= 10 && b < 30)).toBe(true);
    expect(Math.max(...bytes)).toBeGreaterThanOrEqual(30);
  });

  it("tells nothing of recording for a video that isn't live", async () => {
    const run = await fake({
      steps: [{ stdout: `[uroboros]\tsize\t"v1"\t5\t"not_live"\n` }, ...(await finished())],
    });
    const events: ProgressEvent[] = [];
    const sizes: PickedSize[] = [];
    await download(URL, {
      ...run.options,
      workDir: run.workDir,
      format: "b",
      recordingEveryMs: 10,
      onProgress: (event) => events.push(event),
      onSize: (size) => sizes.push(size),
    });
    expect(sizes).toEqual([{ videoId: "v1", bytes: 5, live: false }]);
    expect(events.some((e) => e.phase === "recording")).toBe(false);
  });

  it("stops when asked, yt-dlp finishing the file it has, and resolves with that file", async () => {
    const run = await fake({
      steps: [{ stdout: LIVE }, { writeFile: "v1.mp4.part", content: "so far" }, { hang: true }],
      onSigint: { steps: await finished() },
    });
    const stop = new AbortController();
    const result = await download(URL, {
      ...run.options,
      workDir: run.workDir,
      format: "b",
      stop: stop.signal,
      recordingEveryMs: 20,
      onProgress: (event) => {
        if (event.phase === "recording") stop.abort();
      },
    });
    expect(result.files.map((f) => f.path)).toEqual([`${run.workDir}/v1.mp4`]);
    // Stopped before the broadcast ended: a part of it, not its VOD.
    expect(result.stoppedEarly).toBe(true);
  });

  it("swaps its time limit for the live one, which stops the recording and keeps it", async () => {
    const run = await fake({
      steps: [{ stdout: LIVE }, { hang: true }],
      onSigint: { steps: await finished() },
    });
    const began = Date.now();
    // Room for the fake to start and say it's live within the first limit, as yt-dlp has hours.
    const result = await download(URL, {
      ...run.options,
      workDir: run.workDir,
      format: "b",
      timeoutMs: 1000,
      liveTimeoutMs: 1500,
    });
    // Past the first limit: the live one, counted from the line that said so, took its place.
    expect(Date.now() - began).toBeGreaterThanOrEqual(1450);
    expect(result.files).toHaveLength(1);
    expect(result.stoppedEarly).toBe(true);
  });

  it("times out a stop yt-dlp doesn't finish within its grace", async () => {
    const run = await fake({
      steps: [{ stdout: LIVE }, { writeFile: "v1.mp4.part", content: "so far" }, { hang: true }],
      onSigint: { steps: [{ hang: true }] },
    });
    const stop = new AbortController();
    const pending = download(URL, {
      ...run.options,
      workDir: run.workDir,
      format: "b",
      stop: stop.signal,
      stopGraceMs: 200,
      killGraceMs: 100,
      recordingEveryMs: 20,
      onProgress: () => {
        stop.abort();
      },
    });
    const error = await pending.then(
      () => null,
      (err: unknown) => err,
    );
    expect(error).toBeInstanceOf(YtDlpError);
    expect((error as YtDlpError).kind).toBe("timed_out");
  });
});
