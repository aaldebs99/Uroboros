import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import { cgroupMemoryMax, workersForMemory } from "./tools/ratchet/src/testWorkers.ts";

// No more workers than the memory a container may use holds: a CI job's 12 GiB couldn't hold the 59
// Vitest started on a 60-CPU node (tools/ratchet/src/testWorkers.ts). Vitest's own count elsewhere.
const maxWorkers = workersForMemory(cgroupMemoryMax(), availableParallelism());

export default defineConfig({
  test: {
    ...(maxWorkers === undefined ? {} : { maxWorkers }),
    projects: [
      // Each workspace package brings its own vitest.config.ts. A bare `tools/*` glob would also
      // match loose files, which Vitest rejects as a project.
      "apps/*/vitest.config.ts",
      "packages/*/vitest.config.ts",
      "tools/*/vitest.config.ts",
    ],
    // `mise run test:coverage`: a report of what the suite runs, never a gate.
    coverage: {
      provider: "v8",
      include: ["apps/*/src/**/*.{ts,tsx}", "packages/*/src/**/*.ts", "tools/*/src/**/*.ts"],
      exclude: [
        "**/*.test.{ts,tsx}",
        "**/*.d.ts",
        "**/generated/**",
        "apps/web/src/test/**",
        "packages/ytdlp/src/testFake.ts",
        "tools/ratchet/src/testRepo.ts",
      ],
      reporter: ["text-summary", "html"],
      reportsDirectory: "coverage",
    },
  },
});
