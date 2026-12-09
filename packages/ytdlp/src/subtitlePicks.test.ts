import { describe, expect, it } from "vitest";
import { VideoInfo } from "./info.ts";
import { pickSubtitles, picksExpired } from "./subtitlePicks.ts";
import { fixture } from "./testFake.ts";

/**
 * Which of a video's subtitles a fetch asks for (docs/library.md "Subtitles and chapters"): its own
 * subtitles in a wanted language, else the captions of what is spoken in that language, never a
 * machine translation (which YouTube rate-limits hard).
 */

type Raw = Record<string, unknown>;

async function dubbed(): Promise<Raw> {
  return JSON.parse(await fixture("info-dubbed.json")) as Raw;
}

const parse = (raw: Raw) => {
  const info = VideoInfo.parse(raw);
  if (info.kind !== "video") throw new Error("not a video");
  return info;
};

const track = (lang: string, more = "") => ({
  ext: "vtt",
  url: `https://example.test/subs?lang=${lang}${more}&expire=4102444800`,
  name: lang,
});

const EN_AUTO = { languages: ["en"], automatic: true };

describe("pickSubtitles", () => {
  it("takes the captions of what is spoken, not the code's list, whose last entry is a translation", async () => {
    expect(pickSubtitles(parse(await dubbed()), EN_AUTO)).toEqual([
      { key: "en-orig", lang: "en", automatic: true },
    ]);
  });

  it("takes no captions when automatic ones are off", async () => {
    expect(pickSubtitles(parse(await dubbed()), { languages: ["en"], automatic: false })).toEqual(
      [],
    );
  });

  it("never takes a language that has only translations", async () => {
    expect(pickSubtitles(parse(await dubbed()), { languages: ["de"], automatic: true })).toEqual(
      [],
    );
  });

  it("takes several languages, each from its own spoken track", async () => {
    expect(
      pickSubtitles(parse(await dubbed()), { languages: ["en", "uk"], automatic: true }),
    ).toEqual([
      { key: "en-orig", lang: "en", automatic: true },
      { key: "uk-orig", lang: "uk", automatic: true },
    ]);
  });

  it("prefers the video's own subtitles, every regional variant of the code", async () => {
    const raw = await dubbed();
    raw.subtitles = { en: [track("en")], "en-GB": [track("en-GB")], fr: [track("fr")] };
    expect(pickSubtitles(parse(raw), EN_AUTO)).toEqual([
      { key: "en", lang: "en", automatic: false },
      { key: "en-GB", lang: "en-GB", automatic: false },
    ]);
  });

  it("takes a site's captions under the plain code when they aren't a translation", () => {
    const info = parse({
      id: "v",
      title: "v",
      automatic_captions: { en: [track("en")], fr: [track("en", "&tlang=fr")] },
    });
    expect(pickSubtitles(info, { languages: ["en", "fr"], automatic: true })).toEqual([
      { key: "en", lang: "en", automatic: true },
    ]);
  });

  it("skips a language the video already has, in any variant", async () => {
    expect(pickSubtitles(parse(await dubbed()), EN_AUTO, ["en-GB"])).toEqual([]);
    expect(
      pickSubtitles(parse(await dubbed()), { languages: ["en", "uk"], automatic: true }, ["en"]),
    ).toEqual([{ key: "uk-orig", lang: "uk", automatic: true }]);
  });

  it("asks once for each language, however the choice repeats it", async () => {
    const raw = await dubbed();
    raw.subtitles = { "en-GB": [track("en-GB")] };
    const picks = pickSubtitles(parse(raw), { languages: ["en", "en-GB", "en"], automatic: true });
    expect(picks).toEqual([{ key: "en-GB", lang: "en-GB", automatic: false }]);
  });

  it("ignores keys yt-dlp couldn't be asked for exactly, and an own track named -orig", () => {
    const info = parse({
      id: "v",
      title: "v",
      subtitles: { "en.*": [track("en")], "en-orig": [track("en")] },
      automatic_captions: { "en(x)-orig": [track("en")] },
    });
    expect(pickSubtitles(info, EN_AUTO)).toEqual([]);
  });

  it("never takes an automatic track under a key the video's own subtitles use", () => {
    const info = parse({
      id: "v",
      title: "v",
      subtitles: { "en-US": [track("en-US")] },
      automatic_captions: { "en-US": [track("en-US")] },
    });
    expect(pickSubtitles(info, { languages: ["en-US"], automatic: true })).toEqual([
      { key: "en-US", lang: "en-US", automatic: false },
    ]);
  });
});

describe("picksExpired", () => {
  it("is true once a picked track's link has run out, or is about to", async () => {
    const info = parse(await dubbed());
    const picks = pickSubtitles(info, EN_AUTO);
    expect(picksExpired(info, picks, Date.UTC(2026, 11, 9))).toBe(false);
    // 4102444800 is 2100-01-01T00:00:00Z: two minutes before, it is as good as gone.
    expect(picksExpired(info, picks, 4_102_444_800_000 - 120_000)).toBe(true);
  });

  it("is false for links that say nothing of when they expire", () => {
    const info = parse({
      id: "v",
      title: "v",
      automatic_captions: { en: [{ ext: "vtt", url: "https://example.test/en.vtt" }] },
    });
    expect(picksExpired(info, pickSubtitles(info, EN_AUTO), Date.now())).toBe(false);
  });
});
