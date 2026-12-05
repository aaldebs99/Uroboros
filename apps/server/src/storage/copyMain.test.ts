import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { seedEntry } from "../../test/library.ts";
import { TestDb } from "../../test/testDb.ts";
import { TestS3 } from "../../test/testS3.ts";
import type { StorageConfig } from "./config.ts";
import { main } from "./copyMain.ts";
import { createStore } from "./index.ts";

/**
 * `storage.mjs copy --to <file>` (docs/downloads.md "Moving between S3 and a filesystem"): the
 * source is the process's own settings, the target a file of the same settings.
 */

type S3Config = Extract<StorageConfig, { kind: "s3" }>;

let t: TestDb;
const folders: string[] = [];

beforeEach(async () => {
  t = await TestDb.create();
});
afterEach(async () => {
  await t.close();
  await Promise.all(folders.splice(0).map((f) => rm(f, { recursive: true, force: true })));
});

const tempFolder = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "uroboros-copymain-"));
  folders.push(dir);
  return dir;
};

const folderEnv = (root: string) => ({
  UROBOROS_STORAGE: "filesystem",
  UROBOROS_STORAGE_ROOT: root,
});
const bucketEnv = (c: S3Config) => ({
  UROBOROS_STORAGE: "s3",
  UROBOROS_S3_ENDPOINT: c.endpoint,
  UROBOROS_S3_BUCKET: c.bucket,
  UROBOROS_S3_ACCESS_KEY_ID: c.accessKeyId,
  UROBOROS_S3_SECRET_ACCESS_KEY: c.secretAccessKey,
});

/** A settings file as `.env` writes them, comments and quotes included. */
async function settingsFile(vars: Record<string, string>): Promise<string> {
  const path = join(await tempFolder(), "target.env");
  const lines = Object.entries(vars).map(([k, v]) => `${k}="${v}"`);
  await writeFile(path, `# the new store\n${lines.join("\n")}\n`);
  return path;
}

/** Runs the command; returns its exit code and everything it printed. */
async function run(argv: string[], env: Record<string, string>) {
  const lines: string[] = [];
  const print = (line: string) => void lines.push(line);
  const code = await main(argv, { DATABASE_URL: t.url, ...env }, { log: print, error: print });
  return { code, output: lines.join("\n") };
}

/** A library of one video, its file in a folder store; returns the folder and the file's key. */
async function oneVideo(): Promise<{ root: string; key: string }> {
  const root = await tempFolder();
  const { userId } = await signedIn(t.db, { username: "copier" });
  const key = "media/v1/p-r.mp4";
  await seedEntry(t.db, userId, { videoId: "v1", storageKey: key });
  await createStore({ kind: "filesystem", root }).putBytes(key, Buffer.from("video"), "video/mp4");
  return { root, key };
}

describe("storage copy", () => {
  it("copies the library to the store a settings file names, and says what it did", async () => {
    const { root, key } = await oneVideo();
    const target = await TestS3.bucket();
    const { code, output } = await run(
      ["copy", "--to", await settingsFile(bucketEnv(target))],
      folderEnv(root),
    );
    expect(code).toBe(0);
    expect(output).toMatch(/copied 1 file \(5 B\), 0 already there, 0 missing, 0 failed/);
    expect(await createStore(target).stat(key)).toEqual({ size: 5 });
  });

  it("only says what it would copy in a dry run", async () => {
    const { root, key } = await oneVideo();
    const target = await TestS3.bucket();
    const { code, output } = await run(
      ["copy", "--to", await settingsFile(bucketEnv(target)), "--dry-run"],
      folderEnv(root),
    );
    expect(code).toBe(0);
    expect(output).toMatch(/would copy 1 file \(5 B\)/);
    expect(await createStore(target).stat(key)).toBeNull();
  });

  it("exits 1, naming the file, when one can't be copied", async () => {
    const { root, key } = await oneVideo();
    const nowhere = { ...(await TestS3.bucket()), bucket: "never-made" };
    const { code, output } = await run(
      ["copy", "--to", await settingsFile(bucketEnv(nowhere))],
      folderEnv(root),
    );
    expect(code).toBe(1);
    expect(output).toContain(key);
  });

  it("refuses to copy a store onto itself", async () => {
    const { root } = await oneVideo();
    const { code, output } = await run(
      ["copy", "--to", await settingsFile(folderEnv(`${root}/`))],
      folderEnv(root),
    );
    expect(code).toBe(2);
    expect(output).toMatch(/same store/);
  });

  it("refuses a target folder that isn't there, as one not mounted", async () => {
    const { root } = await oneVideo();
    const { code, output } = await run(
      ["copy", "--to", await settingsFile(folderEnv(join(root, "nowhere")))],
      folderEnv(root),
    );
    expect(code).toBe(2);
    expect(output).toMatch(/UROBOROS_STORAGE_ROOT/);
  });

  it("names a setting the target's file lacks", async () => {
    const { root } = await oneVideo();
    const { UROBOROS_S3_BUCKET: _, ...noBucket } = bucketEnv(await TestS3.bucket());
    const { code, output } = await run(
      ["copy", "--to", await settingsFile(noBucket)],
      folderEnv(root),
    );
    expect(code).toBe(2);
    expect(output).toMatch(/UROBOROS_S3_BUCKET/);
  });

  it.each([[[]], [["copy"]], [["copy", "--to"]], [["move", "--to", "x.env"]]])(
    "says how to run it, given %j",
    async (argv) => {
      const { code, output } = await run(argv, folderEnv(await tempFolder()));
      expect(code).toBe(2);
      expect(output).toMatch(/usage: storage copy --to <settings file>/);
    },
  );
});
