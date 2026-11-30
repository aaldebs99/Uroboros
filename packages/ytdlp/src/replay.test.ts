import { describe, expect, it } from "vitest";
import { streamReplay } from "./replay.ts";

/**
 * A stream's probe answer kept for its pull (docs/streams.md "How fast it starts"): yt-dlp loads
 * it with `--load-info-json` rather than extracting the link again.
 */

const EPOCH = 1_796_014_882;
const fmt = (id: string, extra: Record<string, unknown> = {}) => ({
  format_id: id,
  url: `https://media.example/${id}?expire=${String(EPOCH + 21_600)}&sig=abc`,
  protocol: "https",
  http_headers: { "User-Agent": "yt-dlp" },
  ...extra,
});
const answer = (over: Record<string, unknown> = {}) => ({
  id: "aqz-KE-bpKQ",
  title: "Big Buck Bunny",
  extractor: "youtube",
  webpage_url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
  epoch: EPOCH,
  format_id: "299+140",
  formats: [fmt("18"), fmt("140"), fmt("299"), fmt("399")],
  requested_formats: [fmt("299"), fmt("140")],
  requested_downloads: [{ filepath: "x" }],
  thumbnails: [{ url: "https://i.example/1.jpg" }],
  heatmap: [{ start_time: 0, value: 1 }],
  subtitles: { en: [] },
  automatic_captions: { en: [] },
  ...over,
});
const info = (r: ReturnType<typeof streamReplay>) => r?.info as Record<string, unknown>;
const ids = (r: ReturnType<typeof streamReplay>) =>
  (info(r).formats as { format_id: string }[]).map((f) => f.format_id);

describe("streamReplay", () => {
  it("keeps the formats yt-dlp picked, without the heavy lists, so it fits a job's row", () => {
    const r = streamReplay(answer());
    expect(ids(r)).toEqual(["299", "140"]);
    expect(info(r)).toMatchObject({ id: "aqz-KE-bpKQ", extractor: "youtube", epoch: EPOCH });
    for (const gone of [
      "requested_formats",
      "requested_downloads",
      "thumbnails",
      "heatmap",
      "subtitles",
      "automatic_captions",
    ]) {
      expect(info(r)).not.toHaveProperty(gone);
    }
  });

  it("keeps every other format a quality switch may pick: SDR video it copies, audio alone", () => {
    const video = (id: string, vcodec: string, extra: Record<string, unknown> = {}) =>
      fmt(id, { vcodec, acodec: "none", height: 720, dynamic_range: "SDR", ...extra });
    const r = streamReplay(
      answer({
        formats: [
          fmt("sb0", { vcodec: "none", acodec: "none", format_note: "storyboard" }),
          fmt("140", { vcodec: "none", acodec: "mp4a.40.2" }),
          fmt("251", { vcodec: "none", acodec: "opus" }),
          video("136", "avc1.4d401f"),
          video("247", "vp9"),
          video("398", "av01.0.05M.08"),
          video("299", "avc1.64002a", { height: 1080 }),
          video("701", "av01.0.13M.10.0.110.09.16.09.0", { dynamic_range: "HDR10" }),
          video("drm", "avc1.4d401f", { has_drm: true }),
          video("hev", "hvc1.1.6.L120.90"),
          video("noh", "avc1.4d401f", { height: null }),
        ],
        requested_formats: [fmt("299"), fmt("140")],
      }),
    );
    expect(ids(r)).toEqual(["299", "140", "251", "136", "247", "398"]);
  });

  it("takes a single picked format from the formats when nothing was merged", () => {
    const r = streamReplay(answer({ format_id: "18", requested_formats: undefined }));
    expect(ids(r)).toEqual(["18"]);
  });

  it("keeps no cookies: the run's own cookies file gives yt-dlp them again", () => {
    const withCookies = fmt("299", {
      cookies: "SID=secret; Domain=.example",
      http_headers: { "User-Agent": "yt-dlp", Cookie: "SID=secret" },
    });
    const r = streamReplay(
      answer({
        cookies: "SID=secret",
        http_headers: { Cookie: "SID=secret", Accept: "*/*" },
        requested_formats: [withCookies, fmt("140")],
      }),
    );
    expect(JSON.stringify(r)).not.toContain("secret");
    expect(info(r).http_headers).toEqual({ Accept: "*/*" });
    expect((info(r).formats as { http_headers: unknown }[])[0]?.http_headers).toEqual({
      "User-Agent": "yt-dlp",
    });
  });

  it("lasts until the earliest URL's expiry less five minutes, else half an hour, at most 6 h", () => {
    const soon = fmt("140", { url: `https://media.example/140?expire=${String(EPOCH + 3600)}` });
    expect(streamReplay(answer({ requested_formats: [fmt("299"), soon] }))?.until).toBe(
      (EPOCH + 3600 - 300) * 1000,
    );
    const unsaid = { format_id: "1", url: "https://media.example/live.m3u8", protocol: "m3u8" };
    expect(
      streamReplay(answer({ format_id: "1", requested_formats: undefined, formats: [unsaid] }))
        ?.until,
    ).toBe((EPOCH + 1800) * 1000);
    const far = fmt("299", { url: `https://media.example/299?expire=${String(EPOCH + 86_400)}` });
    expect(streamReplay(answer({ requested_formats: [far] }))?.until).toBe((EPOCH + 21_600) * 1000);
  });

  it("is nothing for an answer without a picked format: a scheduled stream, or no answer", () => {
    expect(
      streamReplay(answer({ format_id: undefined, formats: [], requested_formats: undefined })),
    ).toBeNull();
    expect(streamReplay(answer({ epoch: undefined }))).toBeNull();
    expect(streamReplay(null)).toBeNull();
    expect(streamReplay([1, 2])).toBeNull();
  });
});
