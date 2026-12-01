import { describe, expect, it } from "vitest";
import { chosenUrl, extractVia, relayInfo, WEB_CLIENT_ID } from "./run.ts";

/** An ad-free pull's run and its relay (docs/streams.md "Twitch ads"). */

/** yt-dlp's answer for a Twitch live session, its 1080p60 variant picked. */
const ANSWER = {
  id: "somebody",
  extractor: "twitch:stream",
  epoch: 1_796_090_000,
  format_id: "1080p60",
  url: "https://video-weaver.example/v1/playlist/abc.m3u8",
  protocol: "m3u8_native",
  manifest_url: "https://usher.ttvnw.net/api/channel/hls/somebody.m3u8?token=t",
  http_headers: { "User-Agent": "Mozilla/5.0" },
  formats: [
    {
      format_id: "720p60",
      url: "https://video-weaver.example/v1/playlist/720.m3u8",
      protocol: "m3u8_native",
      vcodec: "avc1.4D401F",
      acodec: "mp4a.40.2",
    },
    {
      format_id: "1080p60",
      url: "https://video-weaver.example/v1/playlist/abc.m3u8",
      manifest_url: "https://usher.ttvnw.net/api/channel/hls/somebody.m3u8?token=t",
      protocol: "m3u8_native",
      vcodec: "avc1.64002A",
      acodec: "mp4a.40.2",
      http_headers: { "User-Agent": "Mozilla/5.0", Cookie: "secret=1" },
    },
  ],
  thumbnails: [{ url: "https://example/t.jpg" }],
};

describe("an ad-free run's answer for yt-dlp", () => {
  it("finds the picked format's playlist", () => {
    expect(chosenUrl(ANSWER)).toBe("https://video-weaver.example/v1/playlist/abc.m3u8");
    expect(
      chosenUrl({ requested_formats: [{ url: "https://w.example/a.m3u8" }], formats: [] }),
    ).toBe("https://w.example/a.m3u8");
    expect(chosenUrl({ formats: [] })).toBeNull();
  });

  it("keeps only the picked format, its playlist the relay's, with no cookie", () => {
    const info = relayInfo(ANSWER, "http://127.0.0.1:4000/twitch/token.m3u8");
    expect(info).toMatchObject({
      id: "somebody",
      url: "http://127.0.0.1:4000/twitch/token.m3u8",
      protocol: "m3u8_native",
    });
    expect(info.formats).toEqual([
      {
        format_id: "1080p60",
        url: "http://127.0.0.1:4000/twitch/token.m3u8",
        protocol: "m3u8_native",
        vcodec: "avc1.64002A",
        acodec: "mp4a.40.2",
        http_headers: { "User-Agent": "Mozilla/5.0" },
      },
    ]);
    expect(info).not.toHaveProperty("manifest_url");
    expect(info).not.toHaveProperty("requested_formats");
  });
});

describe("asking yt-dlp for a Twitch session", () => {
  it("goes through the proxy, as Twitch's web client, with a fresh device id", () => {
    const a = extractVia("proxy.example:2023");
    const b = extractVia(null);
    expect(a.proxy).toBe("http://proxy.example:2023");
    expect(a.extractorArgs).toEqual([`twitch:client_id=${WEB_CLIENT_ID}`]);
    expect(a.headers?.["X-Device-Id"]).toMatch(/^[0-9a-f]{32}$/);
    expect(b.proxy).toBeUndefined();
    expect(b.headers?.["X-Device-Id"]).not.toBe(a.headers?.["X-Device-Id"]);
  });
});
