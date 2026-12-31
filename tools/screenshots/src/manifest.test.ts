import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type DemoIds, SHOTS, fileStem } from "./manifest.ts";

/** Every path the SPA's router declares (`path: "..."` in apps/web/src/router.tsx). */
function routerPaths(): Set<string> {
  const source = readFileSync(
    join(import.meta.dirname, "..", "..", "..", "apps", "web", "src", "router.tsx"),
    "utf8",
  );
  return new Set([...source.matchAll(/\bpath: "([^"]+)"/g)].map((m) => m[1] ?? ""));
}

const IDS: DemoIds = {
  now: "2026-11-20T15:00:00.000Z",
  watchEntryId: "11111111-1111-4111-8111-111111111111",
  channelKey: "youtube:UCdemo",
  playlistId: "22222222-2222-4222-8222-222222222222",
  requestId: "33333333-3333-4333-8333-333333333333",
  publicCode: "AbCdEf123456",
};

/** `pattern` (a router path, `$param` segments) as a regex over a URL's path. */
const patternRegex = (pattern: string) =>
  new RegExp(`^${pattern.replace(/\$[A-Za-z]+/g, "[^/?#]+")}$`);

describe("the screenshot manifest", () => {
  it("names every shot once, in lowercase kebab-case", () => {
    const ids = SHOTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
  });

  it("only visits routes the SPA's router declares", () => {
    const paths = routerPaths();
    for (const shot of SHOTS) expect(paths, shot.id).toContain(shot.route);
  });

  it("builds each URL on its route from the seed's ids", () => {
    for (const shot of SHOTS) {
      const url = new URL(shot.url(IDS), "http://uroboros.test");
      expect(url.pathname, shot.id).toMatch(patternRegex(shot.route));
    }
  });

  it("covers the library, the watch page and downloads on a phone", () => {
    const phone = SHOTS.filter((s) => s.devices.includes("phone")).map((s) => s.id);
    expect(phone).toEqual(expect.arrayContaining(["library", "watch", "downloads"]));
  });

  it("offers the mini player beside the library alone, and only to a signed-in person", () => {
    const offering = SHOTS.filter((s) => s.playingElsewhere === true);
    expect(offering.map((s) => s.id)).toEqual(["library"]);
    for (const shot of offering) expect(shot.signedIn, shot.id).toBe(true);
  });

  it("names files <id>-<theme> on a desktop and <id>-phone-<theme> on a phone", () => {
    expect(fileStem("library", "desktop", "dark")).toBe("library-dark");
    expect(fileStem("watch", "phone", "light")).toBe("watch-phone-light");
  });
});
