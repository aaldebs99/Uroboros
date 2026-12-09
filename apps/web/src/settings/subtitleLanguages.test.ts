import { describe, expect, it } from "vitest";

import { SUBTITLE_LANGUAGES, languageName } from "./subtitleLanguages";

/** The languages a profile's subtitles are picked from, by name (Settings › Profiles). */

describe("SUBTITLE_LANGUAGES", () => {
  it("names each language YouTube captions in, once, in alphabetical order", () => {
    const names = SUBTITLE_LANGUAGES.map((l) => l.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
    expect(SUBTITLE_LANGUAGES).toEqual(
      expect.arrayContaining([
        { code: "en", name: "English" },
        { code: "es", name: "Spanish" },
        { code: "pt", name: "Portuguese" },
        { code: "zh-Hans", name: "Simplified Chinese" },
        // YouTube's own code for Hebrew.
        { code: "iw", name: "Hebrew" },
      ]),
    );
    expect(SUBTITLE_LANGUAGES.length).toBeGreaterThan(150);
  });

  it("holds codes the server takes: no -orig, no pattern", () => {
    for (const { code } of SUBTITLE_LANGUAGES) {
      expect(code).toMatch(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/);
    }
  });
});

describe("languageName", () => {
  it("names a code, or keeps the code it can't name", () => {
    expect(languageName("de")).toBe("German");
    expect(languageName("pt-BR")).toBe("Brazilian Portuguese");
    expect(languageName("not a code")).toBe("not a code");
  });
});
