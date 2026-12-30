import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..");

/** The server's own files that call `name`, or define it as a function, tests aside. */
async function callersOf(name: string): Promise<string[]> {
  const found: string[] = [];
  for (const file of await readdir(SRC, { recursive: true })) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    if ((await readFile(join(SRC, file), "utf8")).includes(`${name}(`)) found.push(file);
  }
  return found.sort();
}

/**
 * Everything the server asks a site by itself (subscriptions, stream channels, streams, previews,
 * refetches, late subtitles, a broadcast's end) must never have anyone's cookies, and nothing but
 * these two asks for them: each first checks that their owner said yes (docs/downloads.md
 * "Cookies"). A new name here needs that check, and its own test of it.
 */
describe("who opens people's cookies", () => {
  it("is only a download's fetch and a pasted link's look, each after a yes", async () => {
    expect(await callersOf("takeCookies")).toEqual([
      "siteCookies/forJobs.ts",
      "worker/fetchCookies.ts",
      "worker/probe.ts",
    ]);
    expect(await callersOf("withCookiesFor")).toEqual(["worker/probe.ts"]);
    expect(await callersOf("cookiesAad")).toEqual([
      "siteCookies/forJobs.ts",
      "siteCookies/store.ts",
    ]);
  });
});
