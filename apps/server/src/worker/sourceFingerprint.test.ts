import { VideoInfo } from "@uroboros/ytdlp";
import { describe, expect, it } from "vitest";
import { fingerprintOf, type FetchSource } from "./sourceFingerprint.ts";

/** A source's fingerprint as yt-dlp and the site's server answer for it (docs/library.md). */

const info = (formats: object[], formatId: string) =>
  VideoInfo.parse({ id: "x", format_id: formatId, formats });

/** A site's server answering each link with `headers`, noting what it was asked. */
function server(answer: (url: string) => Response) {
  const asked: { url: string; init: RequestInit }[] = [];
  const fetchSource: FetchSource = (url, init) => {
    asked.push({ url, init });
    return Promise.resolve(answer(url));
  };
  return { asked, fetchSource };
}

describe("fingerprintOf", () => {
  it("takes YouTube's sizes and last-modified times from yt-dlp, asking its servers nothing", async () => {
    const s = server(() => new Response(null, { status: 500 }));
    const yt = info(
      [
        {
          format_id: "137",
          protocol: "https",
          filesize: 9,
          url: "https://g.example/v?lmt=11&clen=9",
        },
        {
          format_id: "140",
          protocol: "https",
          filesize_approx: 3,
          url: "https://g.example/a?lmt=22",
        },
      ],
      "137+140",
    );
    expect(await fingerprintOf(s, yt, "youtube")).toEqual([
      { formatId: "137", size: 9, lmt: "11", etag: null, lastModified: null },
      { formatId: "140", size: null, lmt: "22", etag: null, lastModified: null },
    ]);
    expect(s.asked).toEqual([]);
  });

  it("asks another site's server for a single file's first byte, with yt-dlp's headers", async () => {
    const s = server(
      () =>
        new Response("x", {
          status: 206,
          headers: {
            etag: '"abc"',
            "last-modified": "Tue, 29 Dec 2026 10:00:00 GMT",
            "content-range": "bytes 0-0/12345",
          },
        }),
    );
    const vimeo = info(
      [
        {
          format_id: "http-1080p",
          protocol: "https",
          url: "https://cdn.example/v.mp4",
          http_headers: { "User-Agent": "yt-dlp" },
        },
      ],
      "http-1080p",
    );
    expect(await fingerprintOf(s, vimeo, "vimeo")).toEqual([
      {
        formatId: "http-1080p",
        size: 12345,
        lmt: null,
        etag: '"abc"',
        lastModified: "Tue, 29 Dec 2026 10:00:00 GMT",
      },
    ]);
    expect(s.asked[0]?.init.headers).toEqual({ "User-Agent": "yt-dlp", Range: "bytes=0-0" });
  });

  it("asks nothing of a streamed format, and keeps going when a server won't answer", async () => {
    const s = server((url) =>
      url.endsWith(".mp4") ? new Response(null, { status: 403 }) : new Response(null),
    );
    const mixed = info(
      [
        { format_id: "hls-720", protocol: "m3u8_native", url: "https://cdn.example/720.m3u8" },
        { format_id: "audio", protocol: "https", url: "https://cdn.example/a.mp4" },
      ],
      "hls-720+audio",
    );
    expect(await fingerprintOf(s, mixed, "generic")).toEqual([
      { formatId: "hls-720", size: null, lmt: null, etag: null, lastModified: null },
      { formatId: "audio", size: null, lmt: null, etag: null, lastModified: null },
    ]);
    expect(s.asked.map((a) => a.url)).toEqual(["https://cdn.example/a.mp4"]);
  });

  it("has none when yt-dlp chose no format, or one it doesn't list", async () => {
    const s = server(() => new Response(null));
    expect(await fingerprintOf(s, VideoInfo.parse({ id: "x" }), "generic")).toBeNull();
    expect(await fingerprintOf(s, info([{ format_id: "18" }], "22"), "generic")).toBeNull();
  });
});
