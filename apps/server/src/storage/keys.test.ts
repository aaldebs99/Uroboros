import { describe, expect, it } from "vitest";
import { renditionKey, sanitizeSegment, sidecarKey, subtitleKey } from "./keys.ts";

/**
 * Where a stored file goes (docs/downloads.md "Storage"): one key from its ids alone, the same on
 * S3 and a filesystem, so a library copies between them unchanged.
 */

const bytes = (s: string) => Buffer.byteLength(s, "utf8");

describe("sanitizeSegment", () => {
  it.each([
    "a/b",
    "..",
    ".",
    "...hidden",
    "\u0000x",
    "tab\there",
    "back\\slash",
    "",
    null,
    "x".repeat(400),
    "é".repeat(60),
    "   ",
    "😀".repeat(40),
  ])("makes %j a safe path segment", (value) => {
    const out = sanitizeSegment(value);
    expect(out).not.toMatch(/[/\\]/);
    expect(Array.from(out).some((c) => (c.codePointAt(0) ?? 0) < 0x20 || c === "\u007f")).toBe(
      false,
    );
    expect(out.startsWith(".")).toBe(false);
    expect(out).not.toBe("");
    expect(bytes(out)).toBeLessThanOrEqual(100);
    expect(Buffer.from(out, "utf8").toString("utf8")).toBe(out);
    expect(out).not.toMatch(/�/);
  });

  it("keeps an ordinary title as it is", () => {
    expect(sanitizeSegment("Big Buck Bunny (4K)")).toBe("Big Buck Bunny (4K)");
  });
});

describe("keys", () => {
  it("names a rendition and its sidecars by their ids, whatever the store", () => {
    expect(renditionKey("m1", "p1", "r1", "mp4")).toBe("media/m1/p1-r1.mp4");
    expect(sidecarKey("m1", "thumbnail", "jpg")).toBe("media/m1/thumbnail.jpg");
    expect(sidecarKey("m1", "info", "json")).toBe("media/m1/info.json");
  });

  it("names subtitle files per language, safely", () => {
    expect(subtitleKey("m1", "en")).toBe("media/m1/subs/en.vtt");
    expect(subtitleKey("m1", "../x")).toBe("media/m1/subs/_x.vtt");
  });
});
