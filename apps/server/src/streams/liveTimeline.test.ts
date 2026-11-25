import { describe, expect, it } from "vitest";
import { fragment, initSegment } from "../../test/fmp4.ts";
import { Fmp4Reader, type Fragment, presentationTime } from "../transcode/fmp4.ts";
import { LiveTimeline } from "./liveTimeline.ts";

/** A live stream's timeline kept continuous across jumps in its source (docs/streams.md). */

const VIDEO = 1;
const AUDIO = 2;

function reader() {
  const r = new Fmp4Reader();
  r.push(
    initSegment([
      { id: VIDEO, kind: "vide", timescale: 90000 },
      { id: AUDIO, kind: "soun", timescale: 48000 },
    ]),
  );
  let seq = 0;
  /** A keyframe fragment at `t` seconds lasting `d`, audio alongside (or audio alone). */
  return (t: number, d = 2, audioOnly = false) =>
    r.push(
      fragment(
        ++seq,
        audioOnly
          ? [{ trackId: AUDIO, decodeTime: BigInt(Math.round(t * 48000)), durations: [1024] }]
          : [
              { trackId: VIDEO, decodeTime: BigInt(Math.round(t * 90000)), durations: [d * 90000] },
              { trackId: AUDIO, decodeTime: BigInt(Math.round(t * 48000)), durations: [1024] },
            ],
      ),
    )[0] as Fragment;
}

const times = (fs: Fragment[], track = VIDEO) => fs.map((f) => presentationTime(f, track));

describe("LiveTimeline", () => {
  it("leaves a continuous timeline as it is", () => {
    const at = reader();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    expect(times([0, 2, 4.15, 6.15].map((t) => line.fix(at(t))))).toEqual([0, 2, 4.15, 6.15]);
  });

  it("takes out a jump forward, carrying on where the last fragment ended", () => {
    const at = reader();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    const fixed = [28, 30, 7972, 7974].map((t) => line.fix(at(t)));
    expect(times(fixed)).toEqual([28, 30, 32, 34]);
    // The audio in the same fragments moves with it.
    expect(times(fixed, AUDIO)).toEqual([28, 30, 32, 34]);
  });

  it("takes out a jump back too, and moves audio between keyframes along", () => {
    const at = reader();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    expect(times([100, 102, 3, 5].map((t) => line.fix(at(t))))).toEqual([100, 102, 104, 106]);
    expect(presentationTime(line.fix(at(6, 0, true)), AUDIO)).toBe(107);
  });

  it("takes out a lone outlier whose neighbour's duration points at it (seen on Twitch)", () => {
    const at = reader();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    // ffmpeg times a fragment's last sample by the next packet: the fragment before an outlier
    // claims to last until it.
    const fixed = [
      line.fix(at(26)),
      line.fix(at(28)),
      line.fix(at(30, 8600.098)),
      line.fix(at(8630.098, 1.873)),
      line.fix(at(32.14)),
      line.fix(at(34.14)),
    ];
    const t = times(fixed).map((x) => Math.round((x ?? 0) * 1000) / 1000);
    expect(t).toEqual([26, 28, 30, 32, 33.873, 35.873]);
  });

  it("keeps jumps within the limit, a stream's own small gaps", () => {
    const at = reader();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    expect(times([0, 2, 9, 11].map((t) => line.fix(at(t))))).toEqual([0, 2, 9, 11]);
  });
});
