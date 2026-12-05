import { describe, expect, it } from "vitest";
import { cgroupMemoryMax, workersForMemory } from "./testWorkers.ts";

/**
 * How many workers the test run may start: as many as Vitest would, by CPUs, but no more than the
 * memory a container may use holds. A CI job capped at 12 GiB on a 60-CPU node otherwise started
 * about 60, ran out of memory and was killed (exit 137).
 */

const GiB = 1024 ** 3;

/** A cgroup tree whose files hold `files`; any other is missing. */
const reading = (files: Record<string, string>) => (path: string) => {
  const text = files[path];
  if (text === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
  return text;
};

describe("workersForMemory", () => {
  it("leaves Vitest's own count where no memory limit caps the run", () => {
    expect(workersForMemory(null, 60)).toBeUndefined();
  });

  it("takes one worker per 512 MiB a container may use, as a 12 GiB CI job on 60 CPUs", () => {
    expect(workersForMemory(12 * GiB, 60)).toBe(24);
  });

  it("never takes more than Vitest would by its CPUs (all but one)", () => {
    expect(workersForMemory(64 * GiB, 24)).toBe(23);
  });

  it("keeps one worker however little memory there is", () => {
    expect(workersForMemory(256 * 1024 ** 2, 8)).toBe(1);
    expect(workersForMemory(12 * GiB, 1)).toBe(1);
  });
});

describe("cgroupMemoryMax", () => {
  it("reads a container's limit from cgroup v2", () => {
    expect(cgroupMemoryMax(reading({ "/sys/fs/cgroup/memory.max": "12884901888\n" }))).toBe(
      12 * GiB,
    );
  });

  it("is null where cgroup v2 sets none", () => {
    expect(cgroupMemoryMax(reading({ "/sys/fs/cgroup/memory.max": "max\n" }))).toBeNull();
  });

  it("reads cgroup v1's limit, whose unlimited is a huge number", () => {
    const v1 = "/sys/fs/cgroup/memory/memory.limit_in_bytes";
    expect(cgroupMemoryMax(reading({ [v1]: "6442450944\n" }))).toBe(6 * GiB);
    expect(cgroupMemoryMax(reading({ [v1]: "9223372036854771712\n" }))).toBeNull();
  });

  it("is null outside a container, where neither file is there", () => {
    expect(cgroupMemoryMax(reading({}))).toBeNull();
  });
});
