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
const rounded = (fs: Fragment[]) => times(fs).map((t) => t?.toFixed(3));

/**
 * Fragments as a live pull now cuts them: under a second, or less where a keyframe comes, each
 * of 30 fps frames. `last` is what its final frame claims to last: ffmpeg times it by the next
 * packet, so the fragment before a jump claims to last until the jump.
 */
function clips() {
  const r = new Fmp4Reader();
  r.push(initSegment([{ id: VIDEO, kind: "vide", timescale: 90000 }]));
  let seq = 0;
  return (t: number, frames: number, last = 3000) =>
    r.push(
      fragment(++seq, [
        {
          trackId: VIDEO,
          decodeTime: BigInt(Math.round(t * 90000)),
          durations: [...Array.from({ length: frames - 1 }, () => 3000), last],
        },
      ]),
    )[0] as Fragment;
}

/** Every fragment the timeline lets out for `fs`, in order. */
const through = (line: LiveTimeline, fs: Fragment[]) => fs.flatMap((f) => line.fix(f));

describe("LiveTimeline", () => {
  it("carries a restarted run on exactly where the stored parts end, every track alike", () => {
    const at = reader();
    // ffmpeg's offset put the run near 66.192, and the source's own lead-in a little past it.
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10, carryOn: 66.192 });
    const out = through(line, [at(66.38), at(68.38), at(70.38)]);
    expect(times(out).map((t) => t?.toFixed(3))).toEqual(["66.192", "68.192", "70.192"]);
    expect(times(out, AUDIO)[0]?.toFixed(3)).toBe("66.192");
  });

  it("leaves a continuous timeline as it is", () => {
    const at = reader();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    expect(
      times(
        through(
          line,
          [0, 2, 4.15, 6.15].map((t) => at(t)),
        ),
      ),
    ).toEqual([0, 2, 4.15, 6.15]);
  });

  it("takes out a jump forward, carrying on where the last fragment ended", () => {
    const at = reader();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    const fixed = through(
      line,
      [28, 30, 7972, 7974, 7976].map((t) => at(t)),
    );
    expect(times(fixed)).toEqual([28, 30, 32, 34, 36]);
    // The audio in the same fragments moves with it.
    expect(times(fixed, AUDIO)).toEqual([28, 30, 32, 34, 36]);
  });

  it("takes out a jump back too, and moves audio between keyframes along", () => {
    const at = reader();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    expect(
      times(
        through(
          line,
          [100, 102, 3, 5, 7].map((t) => at(t)),
        ),
      ),
    ).toEqual([100, 102, 104, 106, 108]);
    const [audio] = line.fix(at(8, 0, true));
    expect(audio === undefined ? null : presentationTime(audio, AUDIO)).toBe(109);
  });

  it("drops a lone outlier between fragments that carry on (seen on Twitch)", () => {
    const at = reader();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    // ffmpeg times a fragment's last sample by the next packet: the one before an outlier claims
    // to last until it, so durations can't be trusted here, only where fragments start.
    const fixed = through(line, [
      at(26),
      at(28),
      at(30, 8600.098),
      at(8630.098, 1.873),
      at(32.14),
      at(34.14),
    ]);
    expect(times(fixed)).toEqual([26, 28, 30, 32.14, 34.14]);
  });

  it("drops an outlier right after a run's first fragment too", () => {
    const at = reader();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    expect(times(through(line, [at(0, 8905), at(8905), at(2), at(4)]))).toEqual([0, 2, 4]);
  });

  it("lands a jump where the last fragment's frames end, though it was cut short", () => {
    // 0.9 s fragments, the last before the jump 0.4 s (a keyframe came): placed 0.9 s on, as the
    // gap between starts would say, it would leave a 0.5 s hole the player stalls at.
    const clip = clips();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    const fixed = through(line, [
      clip(10, 27),
      clip(10.9, 27),
      // Its last frame claims to last until the jump; the frames before it say 1/30 s each.
      clip(11.8, 12, Math.round((5000 - 11.8 - 11 / 30) * 90000)),
      clip(5000, 27),
      clip(5000.9, 27),
      clip(5001.8, 27),
      // Over 2.5 s of them: more than an outlier, the stream really jumped.
      clip(5002.7, 27),
    ]);
    expect(rounded(fixed)).toEqual([
      "10.000",
      "10.900",
      "11.800",
      "12.200",
      "13.100",
      "14.000",
      "14.900",
    ]);
  });

  it("drops an outlier that came as several short fragments", () => {
    // One 1.9 s outlier (seen on Twitch) comes as three fragments now.
    const clip = clips();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    const fixed = through(line, [
      clip(0, 27),
      clip(0.9, 27),
      clip(8630, 27),
      clip(8630.9, 27),
      clip(8631.8, 3),
      clip(1.8, 27),
      clip(2.7, 27),
    ]);
    expect(rounded(fixed)).toEqual(["0.000", "0.900", "1.800", "2.700"]);
  });

  it("keeps jumps within the limit, a stream's own small gaps", () => {
    const at = reader();
    const line = new LiveTimeline({ trackId: VIDEO, maxJump: 10 });
    expect(
      times(
        through(
          line,
          [0, 2, 9, 11].map((t) => at(t)),
        ),
      ),
    ).toEqual([0, 2, 9, 11]);
  });
});
