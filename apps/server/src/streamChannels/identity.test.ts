import { describe, expect, it } from "vitest";
import { channelFromUrl, channelOf, keysOf, linkChannel, probeTarget } from "./identity.ts";

/** Who a live channel is (docs/streams.md#channels), from a link or from yt-dlp's answer. */

describe("channelFromUrl", () => {
  it("reads a Twitch channel's login, lowercased, from its page", () => {
    expect(channelFromUrl("https://www.twitch.tv/LofiGirl")).toEqual({
      channel: {
        key: "twitch:lofigirl",
        aliases: [],
        site: "twitch",
        name: "LofiGirl",
        liveUrl: "https://www.twitch.tv/lofigirl",
      },
      page: true,
    });
    expect(channelFromUrl("https://twitch.tv/lofigirl/videos")?.page).toBe(true);
    expect(channelFromUrl("https://m.twitch.tv/lofigirl/clip/Abc-123")?.page).toBe(false);
  });

  it("finds no channel in Twitch's own pages or a VOD", () => {
    expect(channelFromUrl("https://www.twitch.tv/videos/2345678901")).toBeNull();
    expect(channelFromUrl("https://www.twitch.tv/directory")).toBeNull();
  });

  it("reads a Kick channel's slug, its VODs belonging to it", () => {
    expect(channelFromUrl("https://kick.com/xQc")).toMatchObject({
      channel: { key: "kick:xqc", site: "kick", liveUrl: "https://kick.com/xqc" },
      page: true,
    });
    expect(
      channelFromUrl("https://kick.com/xqc/videos/0b5a7c1e-6f43-4f6e-9d1c-0a8b3a2c6e11"),
    ).toMatchObject({ channel: { key: "kick:xqc" }, page: false });
    expect(channelFromUrl("https://kick.com/categories")).toBeNull();
  });

  it("reads a YouTube channel's page by its handle, id or old name, played at /live", () => {
    expect(channelFromUrl("https://www.youtube.com/@SkyNews/streams")).toEqual({
      channel: {
        key: "youtube:@skynews",
        aliases: [],
        site: "youtube",
        name: "@SkyNews",
        liveUrl: "https://www.youtube.com/@SkyNews/live",
      },
      page: true,
    });
    expect(
      channelFromUrl("https://www.youtube.com/channel/UCoMdktPbSTixAyNGwb-UYkQ")?.channel,
    ).toMatchObject({
      key: "youtube:UCoMdktPbSTixAyNGwb-UYkQ",
      liveUrl: "https://www.youtube.com/channel/UCoMdktPbSTixAyNGwb-UYkQ/live",
    });
    expect(channelFromUrl("https://www.youtube.com/c/Somebody")?.channel.key).toBe(
      "youtube:c/somebody",
    );
  });

  it("finds no channel in a YouTube video, a link elsewhere, or a broken link", () => {
    expect(channelFromUrl("https://www.youtube.com/watch?v=wLn81U9klQk")).toBeNull();
    expect(channelFromUrl("https://youtu.be/wLn81U9klQk")).toBeNull();
    expect(channelFromUrl("https://example.com/live")).toBeNull();
    expect(channelFromUrl("not a link")).toBeNull();
  });
});

describe("probeTarget", () => {
  it("asks about a channel's page at its live link, and anything else as it is", () => {
    expect(probeTarget("https://www.youtube.com/@SkyNews")).toBe(
      "https://www.youtube.com/@SkyNews/live",
    );
    expect(probeTarget("https://www.twitch.tv/lofigirl/videos")).toBe(
      "https://www.twitch.tv/lofigirl",
    );
    const vod = "https://kick.com/xqc/videos/0b5a7c1e-6f43-4f6e-9d1c-0a8b3a2c6e11";
    expect(probeTarget(vod)).toBe(vod);
    const video = "https://www.youtube.com/watch?v=wLn81U9klQk";
    expect(probeTarget(video)).toBe(video);
  });
});

const answer = (over: Partial<Parameters<typeof channelOf>[0]>) => ({
  extractor: null,
  uploader: null,
  uploaderId: null,
  channel: null,
  channelId: null,
  url: null,
  ...over,
});

describe("channelOf", () => {
  it("knows a Twitch channel by its login", () => {
    expect(
      channelOf(
        answer({ extractor: "twitch:stream", uploader: "LofiGirl", uploaderId: "lofigirl" }),
        "https://www.twitch.tv/lofigirl",
      ),
    ).toMatchObject({ key: "twitch:lofigirl", name: "LofiGirl" });
  });

  it("knows a YouTube channel by its id, its handle kept as another key", () => {
    const found = channelOf(
      answer({
        extractor: "youtube",
        channel: "Sky News",
        channelId: "UCoMdktPbSTixAyNGwb-UYkQ",
        uploaderId: "@SkyNews",
        url: "https://www.youtube.com/watch?v=wLn81U9klQk",
      }),
      "https://www.youtube.com/@SkyNews/live",
    );
    expect(found).toEqual({
      key: "youtube:UCoMdktPbSTixAyNGwb-UYkQ",
      aliases: ["youtube:@skynews"],
      site: "youtube",
      name: "Sky News",
      liveUrl: "https://www.youtube.com/channel/UCoMdktPbSTixAyNGwb-UYkQ/live",
    });
    expect(found === null ? [] : keysOf(found)).toEqual([
      "youtube:UCoMdktPbSTixAyNGwb-UYkQ",
      "youtube:@skynews",
    ]);
  });

  it("knows a Kick channel by the slug in its link, named as the site says", () => {
    expect(
      channelOf(answer({ extractor: "kick:live", uploader: "xQc" }), "https://kick.com/xqc"),
    ).toMatchObject({ key: "kick:xqc", name: "xQc" });
  });

  it("knows no channel on another site", () => {
    expect(
      channelOf(answer({ extractor: "generic", uploader: "Somebody" }), "https://example.com/x"),
    ).toBeNull();
  });
});

describe("linkChannel", () => {
  it("makes another site's live link its own channel", () => {
    expect(linkChannel("https://Example.com/Live/", "The Station")).toEqual({
      key: "url:example.com/live",
      aliases: [],
      site: "example.com",
      name: "The Station",
      liveUrl: "https://Example.com/Live/",
    });
  });
});
