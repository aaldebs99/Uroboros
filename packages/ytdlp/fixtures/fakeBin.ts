#!/usr/bin/env node
/**
 * A stand-in for yt-dlp and ffprobe in tests: it replays the scenario named by
 * FAKE_BIN_SCENARIO (a JSON file) and records its argv to FAKE_BIN_ARGV, and every start's to
 * FAKE_BIN_ARGV + "l" (a JSON line each). Run by node's type stripping, so it imports nothing but
 * node builtins.
 */
import { spawn } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export type Step =
  | { stdout: string }
  /** Raw bytes on stdout (ffmpeg's fragmented MP4), base64-encoded in the scenario. */
  | { stdoutBase64: string }
  | { stderr: string }
  | { sleepMs: number }
  /**
   * Waits until this file exists (relative to the working directory, or absolute): a test's
   * go-ahead, so a run lasts exactly until the test has done what it does meanwhile.
   */
  | { waitForFile: string }
  /**
   * Writes `content` to `writeFile` (relative to the working directory, or absolute). Both may
   * name `{{cwd}}`, and `{{infoDir}}`, where yt-dlp was told to write its `.info.json` (the working
   * directory unless told); the path may also be `{{lastArg}}`, the fake's last argument (ffmpeg's
   * output).
   */
  | { writeFile: string; content: string }
  /**
   * Copies the file named by the value after `copyArgFile` (joined with `name` when that value is
   * a directory) beside the argv record, as `as`, so a test can read a file that is gone by the
   * time the run ends. Nothing is copied when the argument is absent.
   */
  | { copyArgFile: string; name?: string; as: string }
  | { spawnSleeper: string }
  /** Copies stdin to stdout until stdin ends: ffmpeg remuxing what is piped into it. */
  | { pipeStdin: true }
  | { hang: true };

export interface Scenario {
  steps: Step[];
  exitCode?: number;
  /**
   * Alternatives chosen by argument: the first whose `whenArg` is one of the fake's arguments
   * (a URL, say) replaces `steps` and `exitCode`, so one scenario can answer several calls.
   */
  variants?: { whenArg: string; steps: Step[]; exitCode?: number }[];
  ignoreSigterm?: boolean;
  /**
   * What the fake does on SIGINT (yt-dlp asked to finish a live recording): these steps, then
   * exit with `exitCode` (0 by default). Without it, SIGINT ends the fake as it would any process.
   */
  onSigint?: { steps: Step[]; exitCode?: number };
  /** The fake writes its own pid here (relative to its working directory) as it starts. */
  pidFile?: string;
}

/** Where `--paths infojson:<dir>` puts the details; the working directory without one. */
function infoDir(): string {
  const told = process.argv.find((a) => a.startsWith("infojson:"));
  return told === undefined ? process.cwd() : told.slice("infojson:".length);
}

function fill(text: string): string {
  return text.replaceAll("{{cwd}}", process.cwd()).replaceAll("{{infoDir}}", infoDir());
}

/** A path a step names, its placeholders filled. */
function pathOf(path: string): string {
  return resolve(fill(path).replaceAll("{{lastArg}}", process.argv.at(-1) ?? ""));
}

function write(stream: NodeJS.WriteStream, text: string): Promise<void> {
  return new Promise((done) => {
    stream.write(fill(text), () => {
      done();
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => {
    setTimeout(done, ms);
  });
}

function copyArgFile(step: { copyArgFile: string; name?: string; as: string }): void {
  const args = process.argv.slice(2);
  const at = args.indexOf(step.copyArgFile);
  const value = at === -1 ? undefined : args[at + 1];
  const argvFile = process.env["FAKE_BIN_ARGV"];
  if (value === undefined || argvFile === undefined) return;
  const source = step.name === undefined ? value : join(value, step.name);
  if (existsSync(source)) copyFileSync(source, join(dirname(argvFile), step.as));
}

async function pipeStdin(): Promise<void> {
  for await (const chunk of process.stdin) {
    await new Promise<void>((done) => {
      process.stdout.write(chunk as Buffer, () => {
        done();
      });
    });
  }
}

function writeBytes(base64: string): Promise<void> {
  return new Promise((done) => {
    process.stdout.write(Buffer.from(base64, "base64"), () => {
      done();
    });
  });
}

async function run(step: Step): Promise<void> {
  if ("stdout" in step) return write(process.stdout, step.stdout);
  if ("stdoutBase64" in step) return writeBytes(step.stdoutBase64);
  if ("stderr" in step) return write(process.stderr, step.stderr);
  if ("sleepMs" in step) return sleep(step.sleepMs);
  if ("waitForFile" in step) {
    while (!existsSync(resolve(step.waitForFile))) await sleep(10);
    return;
  }
  if ("writeFile" in step) {
    writeFileSync(pathOf(step.writeFile), fill(step.content));
    return;
  }
  if ("copyArgFile" in step) {
    copyArgFile(step);
    return;
  }
  if ("pipeStdin" in step) return pipeStdin();
  if ("spawnSleeper" in step) {
    // Stays in this process's group, as ffmpeg does under yt-dlp.
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
    });
    writeFileSync(resolve(step.spawnSleeper), String(child.pid));
    return;
  }
  setInterval(() => undefined, 1000);
  await new Promise(() => undefined);
}

async function main(): Promise<void> {
  const argvFile = process.env["FAKE_BIN_ARGV"];
  if (argvFile !== undefined) {
    const argv = JSON.stringify(process.argv.slice(2));
    writeFileSync(argvFile, argv);
    // Every start too, one line each, for a test whose code runs the fake more than once.
    appendFileSync(`${argvFile}l`, `${argv}\n`);
  }
  const scenarioFile = process.env["FAKE_BIN_SCENARIO"];
  if (scenarioFile === undefined) throw new Error("FAKE_BIN_SCENARIO is not set");
  const scenario = JSON.parse(readFileSync(scenarioFile, "utf8")) as Scenario;
  if (scenario.pidFile !== undefined) writeFileSync(resolve(scenario.pidFile), String(process.pid));
  if (scenario.ignoreSigterm === true) process.on("SIGTERM", () => undefined);
  const onSigint = scenario.onSigint;
  if (onSigint !== undefined) {
    process.on("SIGINT", () => {
      void (async () => {
        for (const step of onSigint.steps) await run(step);
        process.exit(onSigint.exitCode ?? 0);
      })();
    });
  }
  const args = process.argv.slice(2);
  const chosen = scenario.variants?.find((v) => args.includes(v.whenArg)) ?? scenario;
  for (const step of chosen.steps) await run(step);
  process.exitCode = chosen.exitCode ?? 0;
}

await main();
