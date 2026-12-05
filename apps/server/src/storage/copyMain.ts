import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs, parseEnv } from "node:util";
import { ConfigError, loadMigrateConfig, loadStorageConfig, workDirOf } from "../config.ts";
import { createDb } from "../db/kysely.ts";
import type { StorageConfig } from "./config.ts";
import { copyStore, type CopyResult } from "./copy.ts";
import { createStore } from "./index.ts";

/** Where the command prints: the console, or a test's lines. */
export interface Output {
  log(line: string): void;
  error(line: string): void;
}

const USAGE = "usage: storage copy --to <settings file> [--concurrency N] [--dry-run]";
const PROGRESS_EVERY_MS = 10_000;
const MISSING_SHOWN = 20;

interface Args {
  to: string;
  concurrency: number;
  dryRun: boolean;
}

/** The command line, or null when it isn't one this command takes. */
function parseCommand(argv: string[]): Args | null {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        to: { type: "string" },
        concurrency: { type: "string" },
        "dry-run": { type: "boolean" },
      },
    });
  } catch {
    return null;
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1 || positionals[0] !== "copy" || values.to === undefined) return null;
  const concurrency = values.concurrency === undefined ? 4 : Number(values.concurrency);
  if (!Number.isInteger(concurrency) || concurrency < 1) return null;
  return { to: values.to, concurrency, dryRun: values["dry-run"] === true };
}

/** The target's settings, from a file of the same lines `.env` holds; a bad one names the file. */
function targetConfig(file: string): StorageConfig {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    throw new ConfigError(
      `can't read ${file}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  try {
    return loadStorageConfig(parseEnv(text));
  } catch (err) {
    if (err instanceof ConfigError) throw new ConfigError(`${file}: ${err.message}`);
    throw err;
  }
}

function sameStore(a: StorageConfig, b: StorageConfig): boolean {
  if (a.kind === "filesystem" && b.kind === "filesystem")
    return resolve(a.root) === resolve(b.root);
  if (a.kind === "s3" && b.kind === "s3") {
    return (
      a.bucket === b.bucket && a.endpoint.replace(/\/+$/, "") === b.endpoint.replace(/\/+$/, "")
    );
  }
  return false;
}

/** A filesystem store whose folder isn't there: in `compose run`, most likely one not mounted. */
function missingFolder(config: StorageConfig, which: string): string | null {
  if (config.kind !== "filesystem") return null;
  try {
    if (statSync(config.root).isDirectory()) return null;
  } catch {
    // Not there at all: said below.
  }
  return `UROBOROS_STORAGE_ROOT: ${which} folder ${config.root} isn't there (is it mounted?)`;
}

const UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];

function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return unit === 0 ? `${String(value)} B` : `${value.toFixed(1)} ${UNITS[unit] ?? ""}`;
}

const files = (n: number) => `${String(n)} file${n === 1 ? "" : "s"}`;

function report(r: CopyResult, dryRun: boolean, out: Output): void {
  out.log(
    `${dryRun ? "would copy" : "copied"} ${files(r.copied)} (${formatBytes(r.bytes)}), ` +
      `${String(r.present)} already there, ${String(r.missing.length)} missing, ` +
      `${String(r.failed.length)} failed`,
  );
  if (r.missing.length > 0) {
    const more = r.missing.length - MISSING_SHOWN;
    out.log("missing from the source (rows point at them, the source doesn't hold them):");
    for (const key of r.missing.slice(0, MISSING_SHOWN)) out.log(`  ${key}`);
    if (more > 0) out.log(`  and ${String(more)} more`);
  }
  for (const f of r.failed) out.error(`failed: ${f.key}: ${f.error}`);
}

/** Prints how far it is every 10 s, and once at the end. */
function progress(out: Output): (done: number, total: number) => void {
  let last = Date.now();
  return (done, total) => {
    if (done < total && Date.now() - last < PROGRESS_EVERY_MS) return;
    last = Date.now();
    out.log(`checked ${String(done)} of ${files(total)}`);
  };
}

/**
 * `storage.mjs copy --to <settings file> [--concurrency N] [--dry-run]` (docs/downloads.md "Moving
 * between S3 and a filesystem"): copies every file the database points at from the store this
 * process's settings name (DATABASE_URL and the UROBOROS_STORAGE ones) to the store the settings
 * file names, in the same lines `.env` would hold. Exit codes: 0 done, 1 a file failed or the
 * database or a store couldn't be reached, 2 usage or settings.
 */
export async function main(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
  out: Output = console,
): Promise<number> {
  const args = parseCommand(argv);
  if (args === null) {
    out.error(USAGE);
    return 2;
  }
  let databaseUrl: string;
  let from: StorageConfig;
  let to: StorageConfig;
  try {
    databaseUrl = loadMigrateConfig(env).databaseUrl;
    from = loadStorageConfig(env);
    to = targetConfig(args.to);
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    out.error(err.message);
    return 2;
  }
  const refused = sameStore(from, to)
    ? "the settings file names the same store this one uses"
    : (missingFolder(from, "the source's") ?? missingFolder(to, "the target's"));
  if (refused !== null) {
    out.error(refused);
    return 2;
  }
  const db = createDb(databaseUrl);
  try {
    const result = await copyStore({
      db,
      from: createStore(from),
      to: createStore(to),
      // On the target's own disk, so a file from S3 is renamed into place rather than copied.
      workDir: workDirOf(undefined, to),
      concurrency: args.concurrency,
      dryRun: args.dryRun,
      onProgress: progress(out),
    });
    report(result, args.dryRun, out);
    return result.failed.length > 0 ? 1 : 0;
  } catch (err) {
    out.error(err instanceof Error ? err.message : String(err));
    return 1;
  } finally {
    await db.destroy();
  }
}
