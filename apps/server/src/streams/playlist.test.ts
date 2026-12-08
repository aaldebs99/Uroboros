import { describe, expect, it } from "vitest";
import {
  APPLE_MIN_HOLD_BACK,
  APPLE_UNKNOWN_HOLD_BACK,
  eventPlaylist,
  holdBackFor,
  livePlaylist,
  type StreamPlaylistOptions,
} from "./playlist.ts";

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
    holdBack: 4.25,
  };

  it("lists the last parts' pieces before them, and the pieces of the part being filled", () => {
    expect(livePlaylist(base, low)).toBe(
      [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-TARGETDURATION:7",
        "#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=4.250",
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

  it("hints the next piece of the part being filled, for Apple's player to ask for ahead", () => {
    const lines = livePlaylist(base, { ...low, preloadHint: { n: 45, p: 2 } }).split("\n");
    expect(lines.slice(-3)).toEqual([
      '#EXT-X-PART:DURATION=0.900000,URI="part-45.1.m4s"',
      '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="part-45.2.m4s"',
      "",
    ]);
    const ended = livePlaylist({ ...base, ended: true }, { ...low, preloadHint: { n: 45, p: 2 } });
    expect(ended).not.toContain("PRELOAD-HINT");
  });

  it("says when each part began on the wall clock, before its pieces", () => {
    const at = (n: number) => new Date(Date.UTC(2026, 11, 7, 0, 0, n));
    const lines = livePlaylist({ ...base, programDateTime: at }, low).split("\n");
    const dated = (n: number) => lines.indexOf(`#EXT-X-PROGRAM-DATE-TIME:${at(n).toISOString()}`);
    expect([dated(42), dated(43), dated(44)].every((i) => i > 0)).toBe(true);
    expect(lines[dated(43) + 1]).toBe(
      '#EXT-X-PART:DURATION=0.900000,URI="part-43.0.m4s",INDEPENDENT=YES',
    );
    expect(lines[dated(42) + 1]).toBe("#EXTINF:6.000000,");
    // The part being filled has no date of its own yet.
    expect(lines.filter((l) => l.startsWith("#EXT-X-PROGRAM-DATE-TIME"))).toHaveLength(3);
    expect(livePlaylist(base, low)).not.toContain("PROGRAM-DATE-TIME");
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

describe("holdBackFor", () => {
  /** Pieces stored in bursts every `every` seconds, three at once (one source segment each). */
  const bursts = (every: number, count: number) =>
    Array.from({ length: count }, (_, i) =>
      [0, 0.01, 0.02].map((d) => new Date(1_000_000 + (i * every + d) * 1000)),
    ).flat();

  it("plays a burst's spacing and a part target behind: the source's segments come whole", () => {
    // Twitch's 2 s segments come every 2 s, each three pieces at once.
    expect(holdBackFor(bursts(2, 10))).toBe(3);
    // A 5 s source.
    expect(holdBackFor(bursts(5, 6))).toBe(6);
  });

  it("isn't thrown by one late burst", () => {
    const late = bursts(2, 10).map((d, i) => (i >= 15 ? new Date(d.getTime() + 3700) : d));
    expect(holdBackFor(late)).toBe(3);
  });

  it("stays at least the two part targets HLS asks, and 3 s until bursts say otherwise", () => {
    expect(holdBackFor(bursts(0.5, 20))).toBe(2);
    expect(holdBackFor(bursts(1, 20))).toBe(2);
    expect(holdBackFor(bursts(2, 1))).toBe(3);
    expect(holdBackFor([])).toBe(3);
  });

  it("stays at least the three part targets Apple's player asks", () => {
    const apple = { minimum: APPLE_MIN_HOLD_BACK };
    expect(holdBackFor(bursts(0.5, 20), apple)).toBe(3);
    expect(holdBackFor(bursts(1, 20), apple)).toBe(3);
    expect(holdBackFor(bursts(2, 10), apple)).toBe(3);
    expect(holdBackFor(bursts(5, 6), apple)).toBe(6);
  });

  it("gives what `unknown` says until bursts are known: Apple's 6 s, which a 5 s source needs", () => {
    const apple = { minimum: APPLE_MIN_HOLD_BACK, unknown: APPLE_UNKNOWN_HOLD_BACK };
    expect(holdBackFor([], apple)).toBe(6);
    expect(holdBackFor(bursts(2, 2), apple)).toBe(6);
    expect(holdBackFor(bursts(2, 3), apple)).toBe(3);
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
