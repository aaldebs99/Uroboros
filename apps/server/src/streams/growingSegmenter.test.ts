import { describe, expect, it } from "vitest";
import { fragment, initSegment } from "../../test/fmp4.ts";
import { Fmp4Reader, type Fragment } from "../transcode/fmp4.ts";
import { GrowingSegmenter, type GrowingSegment } from "./growingSegmenter.ts";

/** Cutting a stream's fMP4 into parts as it comes (docs/streams.md). */

const VIDEO = 1;
const AUDIO = 2;

/**
 * The fragments ffmpeg writes for keyframes at `times` (seconds): video at timescale 1000 with
 * each fragment lasting until the next (the last one `lastDuration`), audio alongside.
 */
function fragments(times: number[], lastDuration = 2): Fragment[] {
  const reader = new Fmp4Reader();
  reader.push(
    initSegment([
      { id: VIDEO, kind: "vide", timescale: 1000 },
      { id: AUDIO, kind: "soun", timescale: 48000 },
    ]),
  );
  return times.flatMap((t, i) => {
    const next = times[i + 1] ?? t + lastDuration;
    const bytes = fragment(i + 1, [
      {
        trackId: VIDEO,
        decodeTime: BigInt(Math.round(t * 1000)),
        durations: [Math.round((next - t) * 1000)],
      },
      { trackId: AUDIO, decodeTime: BigInt(Math.round(t * 48000)), durations: [1024] },
    ]);
    return reader.push(bytes) as Fragment[];
  });
}

/**
 * ffmpeg's `-frag_duration` as well as its keyframes: a fragment every `step` seconds up to `until`,
 * those at a keyframe saying so in their flags, the rest not.
 */
function fragmentsBetween(keyframes: number[], step: number, until: number): Fragment[] {
  const reader = new Fmp4Reader();
  reader.push(initSegment([{ id: VIDEO, kind: "vide", timescale: 1000 }]));
  const times = Array.from({ length: Math.round(until / step) }, (_, i) => i * step);
  return times.flatMap((t, i) => {
    const bytes = fragment(i + 1, [
      {
        trackId: VIDEO,
        decodeTime: BigInt(Math.round(t * 1000)),
        durations: [Math.round(step * 1000)],
        keyframe: keyframes.includes(t),
      },
    ]);
    return reader.push(bytes) as Fragment[];
  });
}

/**
 * Fragments starting at `starts` (seconds, in order), each lasting until the next and the last
 * until `until`, on a keyframe where `keyframe` says.
 */
function fragmentsAt(starts: { t: number; keyframe: boolean }[], until: number): Fragment[] {
  const reader = new Fmp4Reader();
  reader.push(initSegment([{ id: VIDEO, kind: "vide", timescale: 1000 }]));
  return starts.flatMap(({ t, keyframe }, i) => {
    const next = starts[i + 1]?.t ?? until;
    const bytes = fragment(i + 1, [
      {
        trackId: VIDEO,
        decodeTime: BigInt(Math.round(t * 1000)),
        durations: [Math.round((next - t) * 1000)],
        keyframe,
      },
    ]);
    return reader.push(bytes) as Fragment[];
  });
}

/**
 * A live pull of keyframes every `gop` seconds for `seconds`, cut where ffmpeg cuts them: at each
 * keyframe and at most every `max` seconds between (`pullFfmpegArgs`'s 0.9 s, which 60 fps makes
 * 0.917 s), so a keyframe interval of 2 s comes as 0.917, 0.917 and 0.166 s.
 */
function pulled(gop: number, seconds: number, max = 0.917): Fragment[] {
  const starts: { t: number; keyframe: boolean }[] = [];
  for (let k = 0; k + 0.0001 < seconds; k += gop) {
    for (let t = k; t + 0.0001 < Math.min(k + gop, seconds); t += max) {
      starts.push({ t: Math.round(t * 1000) / 1000, keyframe: t === k });
    }
  }
  return fragmentsAt(starts, seconds);
}

/** The pieces a segmenter keeps of `frags`, grouped by the part each is in. */
function piecesOf(frags: Fragment[], segmenter: GrowingSegmenter) {
  const parts: { duration: number; independent: boolean }[][] = [];
  for (const f of frags) {
    segmenter.push(f);
    const piece = segmenter.lastPiece;
    if (piece === null) continue;
    (parts[piece.segment] ??= []).push({
      duration: piece.duration,
      independent: piece.independent,
    });
  }
  return parts;
}

/** Every part the segmenter gives for `frags`, the one in progress included. */
function cut(frags: Fragment[], segmenter = new GrowingSegmenter({ trackId: VIDEO, target: 6 })) {
  const parts: GrowingSegment[] = frags.flatMap((f) => segmenter.push(f));
  const last = segmenter.end();
  return last === null ? parts : [...parts, last];
}

const spans = (parts: GrowingSegment[]) => parts.map((p) => [p.start, p.duration]);

describe("GrowingSegmenter", () => {
  it("cuts at the first keyframe at least 6 s in: a keyframe every 2 s makes 6 s parts", () => {
    const frags = fragments([0, 2, 4, 6, 8, 10, 12, 14]);
    const parts = cut(frags);
    expect(spans(parts)).toEqual([
      [0, 6],
      [6, 6],
      [12, 4],
    ]);
    expect(parts[0]?.bytes.equals(Buffer.concat(frags.slice(0, 3).map((f) => f.bytes)))).toBe(true);
  });

  it("makes 10 s parts of a keyframe every 5 s, and 7 s parts of one every 7 s", () => {
    expect(spans(cut(fragments([0, 5, 10, 15, 20], 5)))).toEqual([
      [0, 10],
      [10, 10],
      [20, 5],
    ]);
    expect(spans(cut(fragments([0, 7, 14], 7)))).toEqual([
      [0, 7],
      [7, 7],
      [14, 7],
    ]);
  });

  it("gives each fragment it keeps as a piece of its part, as a live playlist lists them", () => {
    // A live pull's fragments come every second between keyframes: its partial segments.
    const segmenter = new GrowingSegmenter({ trackId: VIDEO, target: 6 });
    const frags = fragmentsBetween([0, 2, 4, 6, 8], 1, 9);
    const pieces = frags.map((f) => {
      segmenter.push(f);
      return segmenter.lastPiece;
    });
    expect(pieces.map((p) => p && [p.segment, p.part, p.start, p.duration, p.independent])).toEqual(
      [
        [0, 0, 0, 1, true],
        [0, 1, 1, 1, false],
        [0, 2, 2, 1, true],
        [0, 3, 3, 1, false],
        [0, 4, 4, 1, true],
        [0, 5, 5, 1, false],
        [1, 0, 6, 1, true],
        [1, 1, 7, 1, false],
        [1, 2, 8, 1, true],
      ],
    );
    expect(pieces[3]?.bytes.equals(frags[3]?.bytes ?? Buffer.alloc(0))).toBe(true);
  });

  it("gives no piece for what comes before the first keyframe", () => {
    const segmenter = new GrowingSegmenter({ trackId: VIDEO, target: 6 });
    const [f0, f1, f2] = fragmentsBetween([2], 1, 3) as [Fragment, Fragment, Fragment];
    segmenter.push(f0);
    expect(segmenter.lastPiece).toBeNull();
    segmenter.push(f1);
    expect(segmenter.lastPiece).toBeNull();
    segmenter.push(f2);
    expect(segmenter.lastPiece).toMatchObject({ segment: 0, part: 0, start: 2 });
  });

  it("gives a finished part only once the next one begins", () => {
    const segmenter = new GrowingSegmenter({ trackId: VIDEO, target: 6 });
    const [f0, f2, f4, f6] = fragments([0, 2, 4, 6]) as [Fragment, Fragment, Fragment, Fragment];
    expect([f0, f2, f4].flatMap((f) => segmenter.push(f))).toEqual([]);
    expect(spans(segmenter.push(f6))).toEqual([[0, 6]]);
  });

  it("starts wherever the stream does: a video on demand's period part-way in", () => {
    expect(spans(cut(fragments([296.6, 298.6, 300.6, 302.6])))[0]).toEqual([296.6, 6]);
  });

  it("keeps a fragment without the reference track in the part it comes in, and drops one before any part", () => {
    const reader = new Fmp4Reader();
    reader.push(
      initSegment([
        { id: VIDEO, kind: "vide", timescale: 1000 },
        { id: AUDIO, kind: "soun", timescale: 48000 },
      ]),
    );
    const audioOnly = (n: number) =>
      reader.push(fragment(n, [{ trackId: AUDIO, decodeTime: 0n }]))[0] as Fragment;
    const video = (n: number, t: number) =>
      reader.push(
        fragment(n, [{ trackId: VIDEO, decodeTime: BigInt(t * 1000), durations: [2000] }]),
      )[0] as Fragment;
    const before = audioOnly(1);
    const first = video(2, 0);
    const during = audioOnly(3);
    const parts = cut([before, first, during]);
    expect(spans(parts)).toEqual([[0, 2]]);
    expect(parts[0]?.bytes.equals(Buffer.concat([first.bytes, during.bytes]))).toBe(true);
  });

  it("cuts an audio stream on its own track", () => {
    const frags = fragments([0, 2, 4, 6, 8]);
    expect(spans(cut(frags, new GrowingSegmenter({ trackId: AUDIO, target: 6 })))).toEqual([
      [0, 6],
      [6, Math.round((2 + 1024 / 48000) * 1e6) / 1e6],
    ]);
  });

  it("closes the part when the timeline goes back, rather than keep it open for good", () => {
    const frags = fragments([0, 2, 4, 6, 8]);
    const back = fragments([1, 3])[0] as Fragment;
    const parts = cut([...frags.slice(0, 2), back]);
    expect(spans(parts)).toEqual([
      [0, 4],
      [1, 2],
    ]);
  });

  it("holds the last part to twice the target, whatever its last fragment claims", () => {
    expect(spans(cut(fragments([0, 2, 4], 500)))).toEqual([[0, 16]]);
  });

  it("holds any part to ten targets, whatever its next fragment's start says", () => {
    expect(spans(cut(fragments([0, 2, 500])))[0]).toEqual([0, 60]);
  });

  it("ends a part at ten targets though no keyframe came, holding no more than that", () => {
    // A source whose keyframes stopped (or never were said): the next part goes on from there.
    const frags = fragmentsBetween([0], 2, 80);
    const parts = cut(frags);
    expect(spans(parts)).toEqual([
      [0, 60],
      [60, 20],
    ]);
    expect(parts[1]?.bytes.equals(Buffer.concat(frags.slice(30).map((f) => f.bytes)))).toBe(true);
  });

  it("cuts only where a fragment starts on a keyframe, and as soon as that one comes", () => {
    // A keyframe every 4 s and a fragment every second: 6 s in is no keyframe, 8 s is.
    const frags = fragmentsBetween([0, 4, 8, 12], 1, 14);
    const segmenter = new GrowingSegmenter({ trackId: VIDEO, target: 6 });
    expect(frags.slice(0, 8).flatMap((f) => segmenter.push(f))).toEqual([]);
    // Finished by the keyframe fragment at 8 itself, not one keyframe later.
    expect(spans(segmenter.push(frags[8] as Fragment))).toEqual([[0, 8]]);
    expect(spans(cut(frags))).toEqual([
      [0, 8],
      [8, 6],
    ]);
  });

  it("drops what comes before the first keyframe: a part starts on one", () => {
    const frags = fragmentsBetween([2, 4, 6, 8, 10], 1, 11);
    const parts = cut(frags);
    expect(spans(parts)).toEqual([
      [2, 6],
      [8, 3],
    ]);
    expect(parts[0]?.bytes.equals(Buffer.concat(frags.slice(2, 8).map((f) => f.bytes)))).toBe(true);
  });

  it("ramps a period's first parts up from `rampFrom`, doubling to the target", () => {
    const keyframes = Array.from({ length: 16 }, (_, i) => i * 2);
    const ramped = new GrowingSegmenter({ trackId: VIDEO, target: 6, rampFrom: 1 });
    expect(spans(cut(fragmentsBetween(keyframes, 1, 32), ramped))).toEqual([
      [0, 2],
      [2, 2],
      [4, 4],
      [8, 6],
      [14, 6],
      [20, 6],
      [26, 6],
    ]);
  });

  it("has nothing to end before any part began", () => {
    expect(new GrowingSegmenter({ trackId: VIDEO, target: 6 }).end()).toBeNull();
  });
});

describe("GrowingSegmenter for a low-latency playlist (`pieceTarget`)", () => {
  const live = () => new GrowingSegmenter({ trackId: VIDEO, target: 6, pieceTarget: 1 });

  it("ends a part on a short piece, its last: Twitch's 2 s keyframes make 2 s parts", () => {
    expect(spans(cut(pulled(2, 12), live()))).toEqual([
      [0, 2],
      [2, 2],
      [4, 2],
      [6, 2],
      [8, 2],
      [10, 2],
    ]);
  });

  it("leaves no piece under 85% of the target but on a keyframe or last in its part (Apple's rule)", () => {
    for (const gop of [1, 1.5, 2, 2.5, 4]) {
      const short = piecesOf(pulled(gop, 24), live()).flatMap((part) =>
        part.slice(0, -1).filter((x) => !x.independent && x.duration < 0.85),
      );
      expect(short, `keyframes every ${String(gop)} s`).toEqual([]);
    }
  });

  it("keeps parts of 6 s and more where the pieces come whole: keyframes every 1.8 s, in 0.9 s", () => {
    expect(spans(cut(pulled(1.8, 14.4, 0.9), live()))).toEqual([
      [0, 7.2],
      [7.2, 7.2],
    ]);
  });

  it("takes a short piece on a keyframe as no reason to cut: keyframes every 0.5 s", () => {
    expect(spans(cut(pulled(0.5, 12), live()))).toEqual([
      [0, 6],
      [6, 6],
    ]);
  });

  it("cuts as before without a piece target (a video on demand's)", () => {
    expect(spans(cut(pulled(2, 12)))).toEqual([
      [0, 6],
      [6, 6],
    ]);
  });
});
