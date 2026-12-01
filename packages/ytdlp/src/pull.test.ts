import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pull } from "./pull.ts";
import { pullFfmpegArgs, pullYtdlpArgs, type PullPlan } from "./pullArgs.ts";
import { FakeRun, readWhenWritten, waitDead, type Scenario } from "./testFake.ts";

/** A stream's pull (docs/streams.md): yt-dlp's stdout piped into ffmpeg, its fMP4 read as it comes. */

const URL = "https://www.twitch.tv/somebody";
const plan: PullPlan = {
  quality: "720",
  live: true,
  from: 0,
  offset: 0,
  copyAudio: true,
  videoCodec: "h264",
};

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((c) => c()));
});
async function fake(scenario: Scenario): Promise<FakeRun> {
  const run = await FakeRun.create(scenario);
  cleanups.push(() => run.close());
  return run;
}
async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "uroboros-pull-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
async function collect(chunks: AsyncIterable<Buffer>): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of chunks) parts.push(c);
  return Buffer.concat(parts);
}
const ignore = async (chunks: AsyncIterable<Buffer>) => {
  await collect(chunks);
};

describe("pull", () => {
  it("pipes yt-dlp's stream through ffmpeg to whoever reads the fragments", async () => {
    const ts = Buffer.from([0x47, 0, 1, 255, 13, 10]);
    const ytdlp = await fake({
      steps: [{ stdoutBase64: ts.toString("base64") }, { stdoutBase64: ts.toString("base64") }],
    });
    const ffmpeg = await fake({ steps: [{ pipeStdin: true }] });
    let got: Buffer = Buffer.alloc(0);
    const end = await pull(
      URL,
      plan,
      { ...ytdlp.options, ffmpeg: ffmpeg.options, jsRuntime: "/usr/local/bin/node" },
      async (fmp4) => {
        got = await collect(fmp4);
      },
    );
    expect(end).toEqual({ stopped: false });
    expect(got.equals(Buffer.concat([ts, ts]))).toBe(true);
    const argv = await ytdlp.argv();
    expect(argv[0]).toBe("--ignore-config");
    expect(argv.slice(argv.indexOf("--output"))).toEqual([
      ...pullYtdlpArgs(plan),
      "--js-runtimes",
      "node:/usr/local/bin/node",
      "--",
      URL,
    ]);
    expect(await ffmpeg.argv()).toEqual(pullFfmpegArgs(plan));
  });

  it("loads a kept answer rather than extract the link again, its file gone after", async () => {
    const ytdlp = await fake({
      steps: [{ copyArgFile: "--load-info-json", as: "info.json" }, { stdoutBase64: "R0dH" }],
    });
    const ffmpeg = await fake({ steps: [{ pipeStdin: true }] });
    const replay = {
      id: "v",
      extractor: "youtube",
      formats: [{ format_id: "18", url: "https://m/18" }],
    };
    await pull(URL, plan, { ...ytdlp.options, ffmpeg: ffmpeg.options, replay }, ignore);
    const argv = await ytdlp.argv();
    expect(argv.slice(argv.indexOf("--output"))).toEqual([
      ...pullYtdlpArgs(plan),
      "--load-info-json",
      expect.stringMatching(/info\.json$/) as unknown as string,
    ]);
    expect(argv).not.toContain(URL);
    expect(JSON.parse((await ytdlp.copied("info.json")) ?? "null")).toEqual(replay);
    // The answer holds signed URLs: its private file is removed once the run ends.
    await expect(access(argv.at(-1) as string)).rejects.toThrow();
  });

  it("fails with yt-dlp's classified error, the saved password scrubbed", async () => {
    const ytdlp = await fake({
      steps: [{ stderr: "ERROR: [youtube] abc: Private video. Sign in (as me:sekrit99)\n" }],
      exitCode: 1,
    });
    const ffmpeg = await fake({ steps: [{ pipeStdin: true }] });
    const logins = [{ site: "youtube", username: "me", password: "sekrit99" }];
    const failure = pull(URL, plan, { ...ytdlp.options, ffmpeg: ffmpeg.options, logins }, ignore);
    await expect(failure).rejects.toMatchObject({
      kind: "private",
      stderrTail: ["ERROR: [youtube] abc: Private video. Sign in (as me:<redacted>)"],
    });
    expect(await ytdlp.argv()).toContain("--netrc");
  });

  it("fails with ffmpeg's reason when ffmpeg fails, and stops yt-dlp", async () => {
    const dir = await scratch();
    const ytdlp = await fake({ steps: [{ hang: true }], pidFile: join(dir, "ytdlp.pid") });
    // ffmpeg fails only once yt-dlp is up (its pid written), however loaded the machine is.
    const ffmpeg = await fake({
      steps: [
        { waitForFile: join(dir, "ytdlp.pid") },
        { stderr: "[mpegts @ 0x5c2a] Invalid data found when processing input\n" },
      ],
      exitCode: 1,
    });
    const failure = pull(URL, plan, { ...ytdlp.options, ffmpeg: ffmpeg.options }, ignore);
    await expect(failure).rejects.toMatchObject({
      kind: "unknown",
      message: "ffmpeg: mpegts: Invalid data found when processing input",
    });
    expect(await waitDead(Number(await readWhenWritten(join(dir, "ytdlp.pid"))))).toBe(true);
  });

  it("fails as spawn_failed when ffmpeg can't start, never bringing the process down", async () => {
    const ytdlp = await fake({ steps: [] });
    const failure = pull(
      URL,
      plan,
      { ...ytdlp.options, ffmpeg: { binary: "/nonexistent/ffmpeg" } },
      ignore,
    );
    await expect(failure).rejects.toMatchObject({ kind: "spawn_failed" });
  });

  it("stops both when its signal aborts, and says it was stopped", async () => {
    const dir = await scratch();
    const ytdlp = await fake({ steps: [{ hang: true }], pidFile: join(dir, "ytdlp.pid") });
    const ffmpeg = await fake({ steps: [{ hang: true }], pidFile: join(dir, "ffmpeg.pid") });
    const controller = new AbortController();
    const running = pull(
      URL,
      plan,
      { ...ytdlp.options, ffmpeg: ffmpeg.options, signal: controller.signal },
      ignore,
    );
    const pids = await Promise.all(
      ["ytdlp.pid", "ffmpeg.pid"].map(async (f) => Number(await readWhenWritten(join(dir, f)))),
    );
    controller.abort();
    expect(await running).toEqual({ stopped: true });
    for (const pid of pids) expect(await waitDead(pid)).toBe(true);
  });

  it("stops both when whoever reads the fragments fails, passing its error on", async () => {
    const dir = await scratch();
    const ytdlp = await fake({ steps: [{ hang: true }], pidFile: join(dir, "ytdlp.pid") });
    const ffmpeg = await fake({ steps: [{ stdoutBase64: "AAEC" }, { hang: true }] });
    const failure = pull(URL, plan, { ...ytdlp.options, ffmpeg: ffmpeg.options }, async (fmp4) => {
      for await (const chunk of fmp4) {
        // Only once yt-dlp is up (its pid written): killed before, it would never write it.
        await readWhenWritten(join(dir, "ytdlp.pid"));
        if (chunk.length > 0) throw new Error("the writer was fenced");
      }
    });
    await expect(failure).rejects.toThrow("the writer was fenced");
    expect(await waitDead(Number(await readWhenWritten(join(dir, "ytdlp.pid"))))).toBe(true);
  });
});
