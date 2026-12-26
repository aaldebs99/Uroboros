import { describe, expect, it } from "vitest";

import {
  DEFAULT_SPONSORBLOCK_COLORS,
  DEFAULT_TWITCH_ADS,
  Preferences,
  PreferencesPatch,
  ProxyServer,
  SponsorBlockColors,
  TwitchAdsSettings,
} from "./index.ts";

/**
 * Settings › Twitch ads (docs/streams.md "Twitch ads"): whether a person's Twitch live streams skip
 * ads, and the proxy servers their playlists go through.
 */

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

describe("a proxy server", () => {
  it("is a host and a port, kept lower-case and trimmed", () => {
    expect(ProxyServer.parse(" Chromium.API.cdn-perfprod.com:2023 ")).toBe(
      "chromium.api.cdn-perfprod.com:2023",
    );
    expect(ProxyServer.parse("10.0.0.2:8080")).toBe("10.0.0.2:8080");
  });

  it("refuses a missing port, a port out of range, a protocol, a path and a login", () => {
    for (const bad of [
      "proxy.example",
      "proxy.example:0",
      "proxy.example:65536",
      "http://proxy.example:8080",
      "proxy.example:8080/path",
      "me:secret@proxy.example:8080",
      "-proxy.example:8080",
      "",
    ]) {
      expect(ok(ProxyServer, bad), bad).toBe(false);
    }
  });
});

describe("the Twitch ads setting", () => {
  it("skips ads through TTV LOL PRO's two proxies until a person chooses", () => {
    expect(DEFAULT_TWITCH_ADS).toEqual({
      skip: true,
      proxies: ["chromium.api.cdn-perfprod.com:2023", "firefox.api.cdn-perfprod.com:2023"],
    });
    expect(Object.isFrozen(DEFAULT_TWITCH_ADS.proxies)).toBe(true);
  });

  it("keeps each proxy once, in the order given", () => {
    expect(
      TwitchAdsSettings.parse({
        skip: true,
        proxies: ["b.example:1", "a.example:2", "B.example:1"],
      }),
    ).toEqual({ skip: true, proxies: ["b.example:1", "a.example:2"] });
  });

  it("needs a proxy to skip ads through, but not to leave them be", () => {
    expect(ok(TwitchAdsSettings, { skip: true, proxies: [] })).toBe(false);
    expect(TwitchAdsSettings.parse({ skip: false, proxies: [] })).toEqual({
      skip: false,
      proxies: [],
    });
  });

  it("holds at most ten proxies", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `p${String(i)}.example:80`);
    expect(ok(TwitchAdsSettings, { skip: true, proxies: eleven })).toBe(false);
    expect(ok(TwitchAdsSettings, { skip: true, proxies: eleven.slice(0, 10) })).toBe(true);
  });

  it("is a preference a patch may change alone", () => {
    expect(PreferencesPatch.parse({ twitchAds: { skip: false, proxies: [] } })).toEqual({
      twitchAds: { skip: false, proxies: [] },
    });
    expect(ok(PreferencesPatch, { twitchAds: { skip: true, proxies: ["nope"] } })).toBe(false);
  });
});

describe("the SponsorBlock colors", () => {
  it("color Exclusive Access, a whole-video label only, in the extension's teal until a person chooses", () => {
    expect(DEFAULT_SPONSORBLOCK_COLORS.exclusive_access).toBe("#008a5c");
  });

  it("read colors from a replica or a page that knows no Exclusive Access color as its default", () => {
    const { exclusive_access: _, ...older } = DEFAULT_SPONSORBLOCK_COLORS;
    expect(SponsorBlockColors.parse({ ...older, sponsor: "#112233" })).toEqual({
      ...DEFAULT_SPONSORBLOCK_COLORS,
      sponsor: "#112233",
    });
    expect(PreferencesPatch.parse({ sponsorBlockColors: older }).sponsorBlockColors).toEqual(
      DEFAULT_SPONSORBLOCK_COLORS,
    );
    expect(Preferences.shape.sponsorBlockColors.parse(older).exclusive_access).toBe("#008a5c");
  });
});
