import { describe, expect, it } from "vitest";
import { eventPlaylist, livePlaylist, type StreamPlaylistOptions } from "./playlist.ts";

/** A stream's HLS media playlists (docs/streams.md). */

const base: StreamPlaylistOptions = {
  segments: [
    { n: 42, duration: 6 },
    { n: 43, duration: 6.02 },
    { n: 44, duration: 4 },
  ],
  targetSeconds: 6,
  ended: false,
  initUrl: "init-1.mp4",
  segmentUrl: (n) => `seg-${String(n)}.m4s`,
};

describe("livePlaylist", () => {
  it("lists the replay window from its first part, without a type or an end", () => {
    expect(livePlaylist(base)).toBe(
      [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-TARGETDURATION:7",
        "#EXT-X-MEDIA-SEQUENCE:42",
        "#EXT-X-INDEPENDENT-SEGMENTS",
        '#EXT-X-MAP:URI="init-1.mp4"',
        "#EXTINF:6.000000,",
        "seg-42.m4s",
        "#EXTINF:6.020000,",
        "seg-43.m4s",
        "#EXTINF:4.000000,",
        "seg-44.m4s",
        "",
      ].join("\n"),
    );
  });

  it("ends once the broadcast has", () => {
    expect(livePlaylist({ ...base, ended: true }).endsWith("seg-44.m4s\n#EXT-X-ENDLIST\n")).toBe(
      true,
    );
  });

  it("never lowers the target duration as long parts leave the window", () => {
    const target = (o: StreamPlaylistOptions) => /TARGETDURATION:(\d+)/.exec(livePlaylist(o))?.[1];
    expect(target({ ...base, segments: [{ n: 50, duration: 2 }], targetSeconds: 10 })).toBe("10");
    expect(target({ ...base, segments: [{ n: 50, duration: 10.4 }] })).toBe("11");
  });
});

describe("livePlaylist at low latency", () => {
  const piece = (n: number, p: number, duration = 0.9, independent = p % 2 === 0) => ({
    n,
    p,
    duration,
    independent,
  });
  const low = {
    // 43's pieces, 44's, and 45's: the part being filled.
    pieces: [
      piece(43, 0),
      piece(43, 1),
      piece(44, 0, 0.9, true),
      piece(44, 1, 0.4, false),
      piece(45, 0),
      piece(45, 1),
    ],
    pieceUrl: (n: number, p: number) => `part-${String(n)}.${String(p)}.m4s`,
  };

  it("lists the last parts' pieces before them, and the pieces of the part being filled", () => {
    expect(livePlaylist(base, low)).toBe(
      [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-TARGETDURATION:7",
        "#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=3.000",
        "#EXT-X-PART-INF:PART-TARGET=1.000",
        "#EXT-X-MEDIA-SEQUENCE:42",
        "#EXT-X-INDEPENDENT-SEGMENTS",
        '#EXT-X-MAP:URI="init-1.mp4"',
        "#EXTINF:6.000000,",
        "seg-42.m4s",
        '#EXT-X-PART:DURATION=0.900000,URI="part-43.0.m4s",INDEPENDENT=YES',
        '#EXT-X-PART:DURATION=0.900000,URI="part-43.1.m4s"',
        "#EXTINF:6.020000,",
        "seg-43.m4s",
        '#EXT-X-PART:DURATION=0.900000,URI="part-44.0.m4s",INDEPENDENT=YES',
        '#EXT-X-PART:DURATION=0.400000,URI="part-44.1.m4s"',
        "#EXTINF:4.000000,",
        "seg-44.m4s",
        '#EXT-X-PART:DURATION=0.900000,URI="part-45.0.m4s",INDEPENDENT=YES',
        '#EXT-X-PART:DURATION=0.900000,URI="part-45.1.m4s"',
        "",
      ].join("\n"),
    );
  });

  it("lists no part being filled once the broadcast has ended, nor pieces of parts it doesn't list", () => {
    const lines = livePlaylist(
      { ...base, ended: true },
      { ...low, pieces: [piece(30, 0), ...low.pieces] },
    ).split("\n");
    expect(lines).not.toContain(
      '#EXT-X-PART:DURATION=0.900000,URI="part-45.0.m4s",INDEPENDENT=YES',
    );
    expect(lines.some((l) => l.includes("part-30."))).toBe(false);
    expect(lines.slice(-3)).toEqual(["seg-44.m4s", "#EXT-X-ENDLIST", ""]);
  });
});

describe("eventPlaylist", () => {
  it("grows a video on demand's period as an EVENT, ending with the pull", () => {
    const lines = eventPlaylist(base, 0).split("\n");
    expect(lines.slice(0, 8)).toEqual([
      "#EXTM3U",
      "#EXT-X-VERSION:7",
      "#EXT-X-TARGETDURATION:7",
      "#EXT-X-PLAYLIST-TYPE:EVENT",
      "#EXT-X-START:TIME-OFFSET=0.000000,PRECISE=YES",
      "#EXT-X-MEDIA-SEQUENCE:42",
      "#EXT-X-INDEPENDENT-SEGMENTS",
      '#EXT-X-MAP:URI="init-1.mp4"',
    ]);
    expect(lines).not.toContain("#EXT-X-ENDLIST");
    expect(eventPlaylist({ ...base, ended: true }, 0).endsWith("#EXT-X-ENDLIST\n")).toBe(true);
  });

  it("starts where its period plays from, not near its newest part", () => {
    // hls.js takes a playlist without an end for live, and starts three parts from its newest: a
    // pull far ahead skipped the video's first half minute. A jump's period plays from its spot,
    // past the keyframe its first part starts on.
    expect(eventPlaylist(base, 2.27).split("\n")).toContain(
      "#EXT-X-START:TIME-OFFSET=2.270000,PRECISE=YES",
    );
    expect(livePlaylist(base)).not.toContain("EXT-X-START");
  });
});
