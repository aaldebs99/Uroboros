import { describe, expect, it } from "vitest";
import { fragment, initSegment } from "../../test/fmp4.ts";
import { Fmp4Reader, type Fragment, type Init, isKeyframe } from "../transcode/fmp4.ts";
import { trueKeyframes } from "./trueKeyframes.ts";

/** A stream's H.264 keyframes, as a browser can start decoding at them (docs/streams.md). */

const VIDEO = 1;

type Picture = [seconds: number, kind: "idr" | "intra"];

/** An init of one video track of `codec`, then a keyframe fragment for each picture. */
function stream(pictures: Picture[], codec?: string): { init: Init; frags: Fragment[] } {
  const reader = new Fmp4Reader();
  const track = { id: VIDEO, kind: "vide" as const, timescale: 1000 };
  const [init] = reader.push(
    initSegment([codec === undefined ? track : { ...track, codec }]),
  ) as Init[];
  const frags = pictures.flatMap(
    ([t, kind], i) =>
      reader.push(
        fragment(i + 1, [
          {
            trackId: VIDEO,
            decodeTime: BigInt(t * 1000),
            keyframe: true,
            // An IDR after its parameter sets, or an intra slice after a recovery point SEI.
            nals: kind === "idr" ? [9, 7, 8, 5] : [9, 6, 1],
          },
        ]),
      ) as Fragment[],
  );
  return { init: init as Init, frags };
}

/** Which pictures are still keyframes once the stream's keyframes are made true. */
function keyframesOf(pictures: Picture[], codec = "avc1"): boolean[] {
  const { init, frags } = stream(pictures, codec);
  const keyframes = trueKeyframes(init, VIDEO);
  return frags.map((f) => isKeyframe(keyframes === null ? f : keyframes.fix(f), VIDEO));
}

describe("trueKeyframes", () => {
  it("demotes the intra pictures between a stream's regular IDRs, YouTube's scene cuts", () => {
    const pictures: Picture[] = [
      [0, "idr"],
      [2.5, "intra"],
      [5, "idr"],
      [6, "intra"],
      [9.5, "intra"],
      [10, "idr"],
    ];
    expect(keyframesOf(pictures)).toEqual([true, false, true, false, false, true]);
  });

  it("keeps the intra keyframes of a stream without regular IDRs, its only places to cut", () => {
    // An open GOP: its first picture its only IDR, every keyframe after it a recovery point.
    const pictures: Picture[] = [
      [0, "idr"],
      [4, "intra"],
      [13, "intra"],
      [20, "intra"],
    ];
    expect(keyframesOf(pictures)).toEqual([true, false, true, true]);
  });

  it("keeps the intra keyframes a run starts on before any IDR, a jump into an open GOP", () => {
    expect(
      keyframesOf([
        [300, "intra"],
        [305, "intra"],
      ]),
    ).toEqual([true, true]);
  });

  it("keeps an intra keyframe from before the last IDR, a timeline that went back", () => {
    expect(
      keyframesOf([
        [10, "idr"],
        [2, "intra"],
      ]),
    ).toEqual([true, true]);
  });

  it("leaves a video that isn't H.264 as it is, or one whose init doesn't say", () => {
    expect(trueKeyframes(stream([], "hvc1").init, VIDEO)).toBeNull();
    expect(trueKeyframes(stream([]).init, VIDEO)).toBeNull();
    expect(trueKeyframes(stream([], "avc3").init, VIDEO)).not.toBeNull();
  });
});
