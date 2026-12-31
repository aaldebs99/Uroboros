import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sweepRunCookies, withCookies } from "./cookies.ts";
import { download } from "./download.ts";
import { YtDlpError } from "./errors.ts";
import { fetchInfoFile } from "./infoFile.ts";
import { probe } from "./probe.ts";
import { FakeRun, fixture, type Scenario } from "./testFake.ts";

const runs: FakeRun[] = [];

async function fake(scenario: Scenario): Promise<FakeRun> {
  const run = await FakeRun.create(scenario);
  runs.push(run);
  return run;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(runs.splice(0).map((run) => run.close()));
});

const URL = "http://127.0.0.1:18765/clip.mp4";
const SECRET = "s3cr3t-c00kie-value";
const COOKIES = `# Netscape HTTP Cookie File\n.example.org\tTRUE\t/\tTRUE\t0\tSID\t${SECRET}\n.example.org\tTRUE\t/\tTRUE\t0\tlang\ten\n`;

/** The clip's details as yt-dlp writes them for a signed-in run: its formats carry the cookies. */
async function infoWithCookies(): Promise<string> {
  const info = JSON.parse(await fixture("info-clip.json")) as Record<string, unknown>;
  const cookies = `SID=${SECRET}; Domain=.example.org`;
  return JSON.stringify({
    ...info,
    cookies,
    // Some sites' tokens, got with the cookies, are headers of the video's.
    http_headers: {
      "User-Agent": "yt-dlp",
      Referer: URL,
      Cookie: `SID=${SECRET}`,
      authorization: "Bearer token-from-the-cookies",
      "X-Site-Token": "token-from-the-cookies",
    },
    formats: [{ format_id: "0", url: URL, cookies, http_headers: { cookie: `SID=${SECRET}` } }],
    subtitles: { en: [{ url: URL, ext: "vtt", cookies }] },
  });
}

/** What yt-dlp prints for the finished file, its details where it was told to write them. */
const finished = (info: string) =>
  `[uroboros]\tfile\t"clip"\t"{{cwd}}/clip.mp4"\t${JSON.stringify(info)}\n`;

const valueAfter = (argv: string[], flag: string) => argv[argv.indexOf(flag) + 1] ?? "";

describe("a run with a person's cookies", () => {
  it("reads them from a private file, gone once the run ends, and never from its arguments", async () => {
    const run = await fake({
      steps: [
        { copyArgFile: "--cookies", as: "cookies-seen" },
        { stdout: await fixture("probe-video.json") },
      ],
    });
    await probe(URL, { ...run.options, cookies: COOKIES });
    const argv = await run.argv();
    const file = valueAfter(argv, "--cookies");
    expect(file).toMatch(/\/uroboros-cookies-[^/]+\/cookies\.txt$/);
    expect(await run.copied("cookies-seen")).toBe(COOKIES);
    expect(argv.join(" ")).not.toContain(SECRET);
    expect(existsSync(dirname(file))).toBe(false);
  });

  it("keeps the file in memory where it can, readable by this user alone", async () => {
    await withCookies(COOKIES, async (file) => {
      if (file === null) throw new Error("no file");
      if (existsSync("/dev/shm")) expect(file.startsWith("/dev/shm/")).toBe(true);
      expect((await stat(file)).mode & 0o777).toBe(0o600);
      expect((await stat(dirname(file))).mode & 0o777).toBe(0o700);
    });
  });

  it("removes the file when the run fails or is cancelled", async () => {
    const failing = await fake({ steps: [{ stderr: "ERROR: nope\n" }], exitCode: 1 });
    await expect(probe(URL, { ...failing.options, cookies: COOKIES })).rejects.toThrow(YtDlpError);
    expect(existsSync(dirname(valueAfter(await failing.argv(), "--cookies")))).toBe(false);

    const hanging = await fake({ steps: [{ hang: true }] });
    const stop = new AbortController();
    const cancelled = expect(
      probe(URL, { ...hanging.options, cookies: COOKIES, signal: stop.signal, killGraceMs: 200 }),
    ).rejects.toMatchObject({ kind: "cancelled" });
    // Only once it runs, and has its cookies.
    await vi.waitFor(() => hanging.argv(), { timeout: 10_000 });
    expect(existsSync(dirname(valueAfter(await hanging.argv(), "--cookies")))).toBe(true);
    stop.abort();
    await cancelled;
    expect(existsSync(dirname(valueAfter(await hanging.argv(), "--cookies")))).toBe(false);
  });

  it("leaves nothing for other runs in yt-dlp's cache, where sites' sign-in tokens go", async () => {
    const run = await fake({ steps: [{ stdout: await fixture("probe-video.json") }] });
    await probe(URL, { ...run.options, cookies: COOKIES });
    expect(await run.argv()).toContain("--no-cache-dir");
    await probe(URL, run.options);
    const plain = await run.argv();
    expect(plain).not.toContain("--no-cache-dir");
    expect(plain).not.toContain("--cookies");
    expect(plain).not.toContain("--paths");
  });

  it("blanks their values in what is kept of yt-dlp's output", async () => {
    const run = await fake({
      steps: [
        { stderr: `[debug] sent ${SECRET} to the site\n` },
        { stderr: "ERROR: the site said en is no language\n" },
      ],
      exitCode: 1,
    });
    const error = await probe(URL, { ...run.options, cookies: COOKIES }).catch((e: unknown) => e);
    if (!(error instanceof YtDlpError)) throw new Error("expected the probe to fail");
    expect(error.stderrTail.join("\n")).not.toContain(SECRET);
    // A short value is an ordinary word, which blanking would only make unreadable.
    expect(error.stderrTail.join("\n")).toContain("the site said en is no language");
  });

  it("blanks the whole of a value that starts with another's, whichever comes first", async () => {
    const run = await fake({
      steps: [{ stderr: `ERROR: the site was sent ${SECRET}.signature\n` }],
      exitCode: 1,
    });
    const longer = `.example.org\tTRUE\t/\tTRUE\t0\tSID2\t${SECRET}.signature\n`;
    const options = { ...run.options, cookies: COOKIES + longer };
    const error = await probe(URL, options).catch((e: unknown) => e);
    if (!(error instanceof YtDlpError)) throw new Error("expected the probe to fail");
    expect(error.stderrTail.join("\n")).not.toContain("signature");
  });

  it("keeps what yt-dlp warns of the cookies, which it says nowhere else", async () => {
    const warning =
      "WARNING: [youtube] The provided YouTube account cookies are no longer valid. They have likely been rotated in the browser as a security measure.";
    const run = await fake({
      steps: [{ stderr: `${warning}\n` }, { stderr: "ERROR: [youtube] x: Private video\n" }],
      exitCode: 1,
    });
    const error = await probe(URL, { ...run.options, cookies: COOKIES }).catch((e: unknown) => e);
    if (!(error instanceof YtDlpError)) throw new Error("expected the probe to fail");
    // The reason is still the error's, and the warning is beside it.
    expect(error.kind).toBe("private");
    expect(error.stderrTail).toContain(warning);
    expect(await run.argv()).not.toContain("--no-warnings");
    await probe(URL, run.options).catch(() => undefined);
    expect(await run.argv()).toContain("--no-warnings");
  });

  it("downloads with the details' cookies left out, and never on the disk", async () => {
    const run = await fake({
      steps: [
        { writeFile: "clip.mp4", content: "media" },
        { writeFile: "{{infoDir}}/clip.info.json", content: await infoWithCookies() },
        { stdout: finished("{{infoDir}}/clip.info.json") },
      ],
    });
    const { files } = await download(URL, {
      ...run.options,
      cookies: COOKIES,
      workDir: run.workDir,
      format: "b",
    });
    const argv = await run.argv();
    const dir = dirname(valueAfter(argv, "--cookies"));
    expect(argv).toContain(`infojson:${dir}`);
    expect(existsSync(dir)).toBe(false);
    expect(files[0]?.infoJsonPath).toBe(join(run.workDir, "clip.info.json"));
    const written = await readFile(join(run.workDir, "clip.info.json"), "utf8");
    expect(written).not.toContain(SECRET);
    expect(written).not.toContain("token-from-the-cookies");
    expect(written).toContain('"User-Agent":"yt-dlp"');
    expect(written).toContain('"Referer"');
    expect(files[0]?.info.title).toBeTruthy();
  });

  it("keeps the details out of the video file, whatever the profile asks", async () => {
    const run = await fake({
      steps: [
        { writeFile: "clip.mp4", content: "media" },
        { writeFile: "{{infoDir}}/clip.info.json", content: await infoWithCookies() },
        { stdout: finished("{{infoDir}}/clip.info.json") },
      ],
    });
    const options = {
      ...run.options,
      workDir: run.workDir,
      format: "b",
      extraArgs: ["--embed-metadata", "--embed-info-json"],
    };
    await download(URL, { ...options, cookies: COOKIES });
    const argv = await run.argv();
    // Embedding metadata embeds the details too, unless told not to.
    expect(argv).toContain("--no-embed-info-json");
    expect(argv).toContain("--embed-metadata");
    expect(argv).not.toContain("--embed-info-json");
    await download(URL, options);
    expect(await run.argv()).toContain("--embed-info-json");
  });

  it("asks for a video's details alone the same way", async () => {
    const run = await fake({
      steps: [{ writeFile: "{{infoDir}}/clip.info.json", content: await infoWithCookies() }],
    });
    const got = await fetchInfoFile(URL, {
      ...run.options,
      cookies: COOKIES,
      workDir: run.workDir,
    });
    expect(got.infoJsonPath).toBe(join(run.workDir, "clip.info.json"));
    expect(await readFile(got.infoJsonPath, "utf8")).not.toContain(SECRET);
  });
});

describe("sweepRunCookies", () => {
  it("removes what a crashed process left, and leaves a live one's", async () => {
    const dir = await mkdtemp(join(tmpdir(), "uroboros-sweep-"));
    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    const parent = process.ppid;
    for (const name of [
      `uroboros-cookies-${String(dead)}-aaaaaa`,
      `uroboros-cookies-${String(process.pid)}-bbbbbb`,
      `uroboros-cookies-${String(parent)}-cccccc`,
      "uroboros-netrc-dddddd",
    ]) {
      await mkdir(join(dir, name));
      await writeFile(join(dir, name, "cookies.txt"), COOKIES);
    }
    // At the start of a process, one under its own id is a dead process's that had the same.
    await sweepRunCookies([dir, join(dir, "absent")]);
    expect((await readdir(dir)).sort()).toEqual([
      `uroboros-cookies-${String(parent)}-cccccc`,
      "uroboros-netrc-dddddd",
    ]);
    await rm(dir, { recursive: true, force: true });
  });
});
