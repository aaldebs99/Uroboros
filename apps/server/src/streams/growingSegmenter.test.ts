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

  it("has nothing to end before any part began", () => {
    expect(new GrowingSegmenter({ trackId: VIDEO, target: 6 }).end()).toBeNull();
  });
});
