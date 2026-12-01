import { describe, expect, it } from "vitest";
import { hasAd, parseMediaPlaylist, RelayWindow } from "./playlist.ts";

/** Twitch's media playlist as the relay reads it, and the playlist it serves ffmpeg (docs/streams.md "Twitch ads"). */

const BASE = "https://video-weaver.example.hls.ttvnw.net/v1/playlist/abc.m3u8";
const at = (s: number) => new Date(Date.UTC(2026, 11, 1, 2, 0, s)).toISOString();

/** A playlist as Twitch writes it: a pre-roll's two ad segments, then the broadcast's. */
const WITH_AD = [
  "#EXTM3U",
  "#EXT-X-VERSION:3",
  "#EXT-X-TARGETDURATION:5",
  "#EXT-X-MEDIA-SEQUENCE:100",
  "#EXT-X-TWITCH-ELAPSED-SECS:19474.000",
  `#EXT-X-DATERANGE:ID="stitched-ad-1-4000",CLASS="twitch-stitched-ad",START-DATE="${at(0)}",DURATION=4.000,X-TV-TWITCH-AD-ROLL-TYPE="PREROLL"`,
  `#EXT-X-DATERANGE:ID="quartile",CLASS="twitch-ad-quartile",START-DATE="${at(0)}",DURATION=2.000`,
  "#EXT-X-DISCONTINUITY",
  `#EXT-X-PROGRAM-DATE-TIME:${at(0)}`,
  "#EXTINF:2.000,DCM|1234",
  "https://ads.example/ad-0.ts",
  `#EXT-X-PROGRAM-DATE-TIME:${at(2)}`,
  "#EXTINF:2.000,DCM|1234",
  "https://ads.example/ad-1.ts",
  "#EXT-X-DISCONTINUITY",
  `#EXT-X-PROGRAM-DATE-TIME:${at(4)}`,
  "#EXTINF:2.002,live",
  "seg-102.ts",
  `#EXT-X-PROGRAM-DATE-TIME:${at(6)}`,
  "#EXTINF:1.998,live",
  "https://video-edge.example/seg-103.ts",
  "",
].join("\n");

/** A broadcast Twitch sends as fMP4 (as ohnePixel's is): its init segment named at the top. */
const FMP4 = [
  "#EXTM3U",
  "#EXT-X-VERSION:6",
  "#EXT-X-TARGETDURATION:6",
  "#EXT-X-MEDIA-SEQUENCE:8279",
  '#EXT-X-MAP:URI="init-0.mp4"',
  `#EXT-X-PROGRAM-DATE-TIME:${at(0)}`,
  "#EXTINF:2.000,live",
  "https://edge.example/v1/segment/a.mp4",
  `#EXT-X-PROGRAM-DATE-TIME:${at(2)}`,
  "#EXTINF:2.000,live",
  "https://edge.example/v1/segment/b.mp4",
  "",
].join("\n");

describe("reading Twitch's media playlist", () => {
  it("lists each segment with its absolute address, length, clock time and whether it is an ad", () => {
    const p = parseMediaPlaylist(WITH_AD, BASE);
    expect(p.targetDuration).toBe(5);
    expect(p.ended).toBe(false);
    expect(p.segments).toEqual([
      {
        uri: "https://ads.example/ad-0.ts",
        duration: 2,
        at: Date.parse(at(0)),
        msn: 100,
        ad: true,
        map: null,
      },
      {
        uri: "https://ads.example/ad-1.ts",
        duration: 2,
        at: Date.parse(at(2)),
        msn: 101,
        ad: true,
        map: null,
      },
      {
        uri: "https://video-weaver.example.hls.ttvnw.net/v1/playlist/seg-102.ts",
        duration: 2.002,
        at: Date.parse(at(4)),
        msn: 102,
        ad: false,
        map: null,
      },
      {
        uri: "https://video-edge.example/seg-103.ts",
        duration: 1.998,
        at: Date.parse(at(6)),
        msn: 103,
        ad: false,
        map: null,
      },
    ]);
    expect(hasAd(p)).toBe(true);
  });

  it("gives each segment of an fMP4 broadcast its init segment, the address made absolute", () => {
    const p = parseMediaPlaylist(FMP4, BASE);
    const init =
      '#EXT-X-MAP:URI="https://video-weaver.example.hls.ttvnw.net/v1/playlist/init-0.mp4"';
    expect(p.segments.map((s) => s.map)).toEqual([init, init]);
  });

  it("keeps what else the init segment's line says, and takes a later one from there on", () => {
    const body = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-TARGETDURATION:2",
      '#EXT-X-MAP:URI="https://edge.example/i.mp4",BYTERANGE="720@0"',
      "#EXTINF:2.000,live",
      "a.mp4",
      '#EXT-X-MAP:URI="j.mp4"',
      "#EXTINF:2.000,live",
      "b.mp4",
    ].join("\n");
    expect(parseMediaPlaylist(body, BASE).segments.map((s) => s.map)).toEqual([
      '#EXT-X-MAP:URI="https://edge.example/i.mp4",BYTERANGE="720@0"',
      '#EXT-X-MAP:URI="https://video-weaver.example.hls.ttvnw.net/v1/playlist/j.mp4"',
    ]);
  });

  it("takes a segment inside an ad's time as an ad, whatever its title says", () => {
    const body = [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:2",
      `#EXT-X-DATERANGE:ID="stitched-ad-2",CLASS="twitch-stitched-ad",START-DATE="${at(10)}",DURATION=4`,
      `#EXT-X-PROGRAM-DATE-TIME:${at(10)}`,
      "#EXTINF:2.000,live",
      "a.ts",
      `#EXT-X-PROGRAM-DATE-TIME:${at(14)}`,
      "#EXTINF:2.000,live",
      "b.ts",
    ].join("\n");
    expect(parseMediaPlaylist(body, BASE).segments.map((s) => s.ad)).toEqual([true, false]);
  });

  it("says when the broadcast ended, and has no ad without one", () => {
    const body = [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:2",
      `#EXT-X-PROGRAM-DATE-TIME:${at(0)}`,
      "#EXTINF:2.000,live",
      "a.ts",
      "#EXT-X-ENDLIST",
    ].join("\n");
    const p = parseMediaPlaylist(body, BASE);
    expect(p.ended).toBe(true);
    expect(hasAd(p)).toBe(false);
  });
});

describe("the relay's own playlist", () => {
  const seg = (s: number, uri = `s${String(s)}.ts`) => ({
    uri: `https://edge.example/${uri}`,
    duration: 2,
    at: Date.parse(at(s)),
    msn: s,
    ad: false,
    map: null,
  });
  /** An fMP4 segment, whose init segment is `init`'s. */
  const fseg = (s: number, init: string) => ({
    ...seg(s, `s${String(s)}.mp4`),
    map: `#EXT-X-MAP:URI="https://edge.example/${init}.mp4"`,
  });

  it("numbers what it relays on, one sequence across sessions, marking where a session starts", () => {
    const w = new RelayWindow(20);
    w.append([seg(0), seg(2)], false);
    w.append([seg(4)], true);
    expect(w.render()).toBe(
      [
        "#EXTM3U",
        "#EXT-X-VERSION:3",
        "#EXT-X-TARGETDURATION:2",
        "#EXT-X-MEDIA-SEQUENCE:0",
        "#EXT-X-DISCONTINUITY-SEQUENCE:0",
        `#EXT-X-PROGRAM-DATE-TIME:${at(0)}`,
        "#EXTINF:2.000,",
        "https://edge.example/s0.ts",
        `#EXT-X-PROGRAM-DATE-TIME:${at(2)}`,
        "#EXTINF:2.000,",
        "https://edge.example/s2.ts",
        "#EXT-X-DISCONTINUITY",
        `#EXT-X-PROGRAM-DATE-TIME:${at(4)}`,
        "#EXTINF:2.000,",
        "https://edge.example/s4.ts",
        "",
      ].join("\n"),
    );
    expect(w.lastAt()).toBe(Date.parse(at(4)));
  });

  it("names an fMP4 broadcast's init segment before its first segment, at version 6", () => {
    const w = new RelayWindow(20);
    w.append([fseg(0, "a"), fseg(2, "a")], false);
    expect(w.render()).toBe(
      [
        "#EXTM3U",
        "#EXT-X-VERSION:6",
        "#EXT-X-TARGETDURATION:2",
        "#EXT-X-MEDIA-SEQUENCE:0",
        "#EXT-X-DISCONTINUITY-SEQUENCE:0",
        '#EXT-X-MAP:URI="https://edge.example/a.mp4"',
        `#EXT-X-PROGRAM-DATE-TIME:${at(0)}`,
        "#EXTINF:2.000,",
        "https://edge.example/s0.mp4",
        `#EXT-X-PROGRAM-DATE-TIME:${at(2)}`,
        "#EXTINF:2.000,",
        "https://edge.example/s2.mp4",
        "",
      ].join("\n"),
    );
  });

  it("names a new session's init segment after the mark where it takes over, the same one too", () => {
    const w = new RelayWindow(20);
    w.append([fseg(0, "a")], false);
    w.append([fseg(2, "b")], true);
    w.append([fseg(4, "b")], true);
    const lines = w.render().split("\n");
    const at4 = lines.indexOf("https://edge.example/s4.mp4");
    expect(lines.filter((l) => l.startsWith("#EXT-X-MAP"))).toEqual([
      '#EXT-X-MAP:URI="https://edge.example/a.mp4"',
      '#EXT-X-MAP:URI="https://edge.example/b.mp4"',
      '#EXT-X-MAP:URI="https://edge.example/b.mp4"',
    ]);
    expect(lines.slice(at4 - 4, at4 - 2)).toEqual([
      "#EXT-X-DISCONTINUITY",
      '#EXT-X-MAP:URI="https://edge.example/b.mp4"',
    ]);
  });

  it("still names the init segment once the segment it came with slid out", () => {
    const w = new RelayWindow(2);
    w.append([fseg(0, "a"), fseg(2, "a"), fseg(4, "a")], false);
    const text = w.render();
    expect(text).not.toContain("s0.mp4");
    expect(text.match(/#EXT-X-MAP/g)).toHaveLength(1);
    expect(text.indexOf("#EXT-X-MAP")).toBeLessThan(text.indexOf("#EXTINF"));
  });

  it("keeps a sliding window, counting the session marks that slid out", () => {
    const w = new RelayWindow(2);
    w.append([seg(0)], false);
    w.append([seg(2)], true);
    w.append([seg(4), seg(6)], false);
    const text = w.render();
    expect(text).toContain("#EXT-X-MEDIA-SEQUENCE:2");
    expect(text).toContain("#EXT-X-DISCONTINUITY-SEQUENCE:1");
    expect(text).not.toContain("s2.ts");
    expect(text.match(/#EXTINF/g)).toHaveLength(2);
  });

  it("ends when the broadcast does, and is empty until it has a segment", () => {
    const w = new RelayWindow(20);
    expect(w.size()).toBe(0);
    expect(w.lastAt()).toBeNull();
    w.append([seg(0)], false);
    w.end();
    expect(w.render().trimEnd().endsWith("#EXT-X-ENDLIST")).toBe(true);
  });
});
