import { readFileSync } from "node:fs";

/**
 * How many workers the test run may start (the root vitest.config.ts): as many as Vitest would by
 * its CPUs, but no more than the memory a container may use holds. Vitest counts the host's CPUs,
 * not the container's share: a CI job capped at 12 GiB on a 60-CPU node started about 60 workers
 * of 150–310 MB each, thrashed at its limit and was killed (exit 137, "container not found").
 */

/** What one worker is given: about twice what the heaviest took in that job. */
export const WORKER_MEMORY_BYTES = 512 * 1024 ** 2;

/** Past this a cgroup v1 limit means none (v1 writes "unlimited" as about 2^63). */
const UNLIMITED = 2 ** 60;

/** Where a container's memory limit is, for cgroup v2 and then v1. */
const LIMIT_FILES = ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"];

/**
 * The workers for `memoryMax` bytes on `cpus` CPUs: one per `WORKER_MEMORY_BYTES`, at most Vitest's
 * own count (all CPUs but one), at least one; undefined, Vitest's own, where nothing caps memory.
 */
export function workersForMemory(memoryMax: number | null, cpus: number): number | undefined {
  if (memoryMax === null) return undefined;
  return Math.max(1, Math.min(cpus - 1, Math.floor(memoryMax / WORKER_MEMORY_BYTES)));
}

/**
 * The memory this process's container may use, in bytes, from its cgroup; null where none is set
 * or there is no cgroup file to read (a machine of one's own).
 */
export function cgroupMemoryMax(
  read: (path: string) => string = (path) => readFileSync(path, "utf8"),
): number | null {
  for (const file of LIMIT_FILES) {
    let text: string;
    try {
      text = read(file).trim();
    } catch {
      continue;
    }
    const bytes = Number(text);
    return Number.isFinite(bytes) && bytes > 0 && bytes < UNLIMITED ? bytes : null;
  }
  return null;
}
