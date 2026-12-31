import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { RunFiles } from "./args.ts";
import { strippedOfCookies } from "./replay.ts";

/**
 * A person's cookies for one run (docs/downloads.md "Cookies"). yt-dlp takes them from a file
 * only, so they are in one for as long as it runs: in memory where the system has room for it
 * (`/dev/shm`), readable by this user alone, and removed whatever the run comes to.
 */

const PREFIX = "uroboros-cookies-";
const MEMORY = "/dev/shm";
const INFO = ".info.json";

/** A folder of the run's own under `parent`, named after this process, with the cookies in it. */
async function writeUnder(parent: string, text: string): Promise<string> {
  const dir = await mkdtemp(join(parent, `${PREFIX}${String(process.pid)}-`));
  try {
    await writeFile(join(dir, "cookies.txt"), text, { mode: 0o600 });
    return dir;
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
}

/**
 * Runs `fn` with the path of a private file of these cookies (or null when there are none) and
 * removes it afterwards, with its folder and whatever else the run wrote there.
 */
export async function withCookies<T>(
  text: string | undefined,
  fn: (path: string | null) => Promise<T>,
): Promise<T> {
  if (text === undefined) return fn(null);
  // No `/dev/shm`, or a full one: the temporary folder.
  const dir = await writeUnder(MEMORY, text).catch(() => writeUnder(tmpdir(), text));
  try {
    return await fn(join(dir, "cookies.txt"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * After a run with cookies: brings the details yt-dlp wrote into its private folder to `workDir`,
 * without the cookies it puts in them. Answers that folder; null for a run without cookies, which
 * wrote them into `workDir` itself.
 */
export async function bringDetails(
  files: Pick<RunFiles, "cookies">,
  workDir: string,
): Promise<string | null> {
  if (files.cookies === null) return null;
  const privateDir = dirname(files.cookies);
  for (const name of (await readdir(privateDir)).filter((n) => n.endsWith(INFO))) {
    const info: unknown = JSON.parse(await readFile(join(privateDir, name), "utf8"));
    await writeFile(join(workDir, name), JSON.stringify(strippedOfCookies(info)));
  }
  return privateDir;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Removes the private folders of processes that ended without doing so (killed outright), as a
 * process starts: one under its own id is an earlier process's that had the same, as a container's
 * always does.
 */
export async function sweepRunCookies(
  parents: readonly string[] = [MEMORY, tmpdir()],
): Promise<void> {
  for (const parent of parents) {
    for (const name of await readdir(parent).catch(() => [] as string[])) {
      const pid = new RegExp(`^${PREFIX}(\\d+)-`).exec(name)?.[1];
      if (pid === undefined) continue;
      if (Number(pid) !== process.pid && alive(Number(pid))) continue;
      // Another user's can't be removed, nor read.
      await rm(join(parent, name), { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
