import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "./main.ts";

/** `demoSeed.ts`: 2 for a usage or configuration error, with the reason on stderr. */

// Any file that exists stands in for the font: these runs stop before ffmpeg.
const font = fileURLToPath(import.meta.url);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const run = (env: Record<string, string>) => {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return main(["/nonexistent/ids.json", "maya", font]);
};

const said = (text: string) => {
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining(text));
};

describe("the demo seed's configuration", () => {
  it("exits 2 and says why when UROBOROS_STORAGE is missing", async () => {
    expect(await run({ DATABASE_URL: "postgres://u:p@h/db", UROBOROS_STORAGE: "" })).toBe(2);
    said("UROBOROS_STORAGE must be s3 or filesystem");
  });

  it("exits 2 and says why when DATABASE_URL is missing", async () => {
    const env = { DATABASE_URL: "", UROBOROS_STORAGE: "filesystem", UROBOROS_STORAGE_ROOT: "/m" };
    expect(await run(env)).toBe(2);
    said("DATABASE_URL is required");
  });

  it("exits 2 and says why on storage settings that don't fit together", async () => {
    const env = { DATABASE_URL: "postgres://u:p@h/db", UROBOROS_STORAGE: "filesystem" };
    expect(await run({ ...env, UROBOROS_STORAGE_ROOT: "media" })).toBe(2);
    said("UROBOROS_STORAGE_ROOT must be an absolute path for filesystem storage");
  });
});
