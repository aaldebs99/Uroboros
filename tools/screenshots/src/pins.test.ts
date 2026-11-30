import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..", "..", "..");
const read = (path: string) => readFileSync(join(repo, path), "utf8");

describe("the screenshots' Playwright", () => {
  it("runs the image whose browsers match this package's playwright-core", () => {
    // playwright-core drives only the browser build it was released with, and the image brings
    // it; Renovate groups the two, and this fails a PR that moved one alone.
    const pkg = JSON.parse(read("tools/screenshots/package.json")) as {
      dependencies: Record<string, string>;
    };
    const image = /mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)-\w+@sha256:[0-9a-f]{64}/.exec(
      read("compose.screenshots.yaml"),
    );
    expect(image?.[1]).toBe(pkg.dependencies["playwright-core"]);
  });
});
