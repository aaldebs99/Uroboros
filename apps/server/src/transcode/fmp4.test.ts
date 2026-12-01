import { describe, expect, it } from "vitest";
import { fragment, initSegment } from "../../test/fmp4.ts";
import {
  Fmp4Reader,
  type Fragment,
  fragmentDuration,
  isKeyframe,
  presentationTime,
  demoteKeyframe,
  keyframePicture,
  shiftFragment,
  steadyInit,
} from "./fmp4.ts";

const tracks = [
  { id: 1, kind: "vide" as const, timescale: 12288 },
  { id: 2, kind: "soun" as const, timescale: 48000 },
];

function read(chunks: Buffer[]) {
  const reader = new Fmp4Reader();
  return chunks.flatMap((c) => reader.push(c));
}

describe("Fmp4Reader", () => {
  it("splits the init from the fragments, whatever the chunking", () => {
    const init = initSegment(tracks);
    const f1 = fragment(1, [
      { trackId: 1, decodeTime: 0n },
      { trackId: 2, decodeTime: 0n },
    ]);
    const f2 = fragment(2, [
      { trackId: 1, decodeTime: 73728n },
      { trackId: 2, decodeTime: 288000n },
    ]);
    const all = Buffer.concat([init, f1, f2]);
    const whole = read([all]);
    const bytewise = read([...all].map((b) => Buffer.from([b])));
    for (const out of [whole, bytewise]) {
      expect(out.map((o) => o.kind)).toEqual(["init", "fragment", "fragment"]);
      expect(out[0]?.bytes.equals(init)).toBe(true);
      expect(out[1]?.bytes.equals(f1)).toBe(true);
      expect(out[2]?.bytes.equals(f2)).toBe(true);
    }
  });

  it("reads each track's kind, timescale and codec from the init", () => {
    const [init] = read([initSegment(tracks)]);
    expect(init?.kind === "init" && init.tracks).toEqual(
      new Map([
        [1, { kind: "vide", timescale: 12288, codec: null }],
        [2, { kind: "soun", timescale: 48000, codec: null }],
      ]),
    );
    const described = initSegment([{ id: 1, kind: "vide", timescale: 90000, codec: "avc1" }]);
    const [h264] = read([described]);
    expect(h264?.kind === "init" && h264.tracks.get(1)?.codec).toBe("avc1");
  });

  it("reports a fragment's presentation time per track, composition offset included", () => {
    const out = read([
      initSegment(tracks),
      fragment(1, [
        { trackId: 1, decodeTime: 73728n - 512n, cts: 512 },
        { trackId: 2, decodeTime: 287000n },
      ]),
    ]);
    const f = out[1] as Fragment;
    expect(presentationTime(f, 1)).toBe(6);
    expect(presentationTime(f, 2)).toBeCloseTo(5.979, 3);
    expect(presentationTime(f, 3)).toBeNull();
  });

  it("clamps a negative decode time (encoder priming) to 0 in the bytes too", () => {
    const out = read([
      initSegment(tracks),
      fragment(1, [
        { trackId: 1, decodeTime: 0n },
        { trackId: 2, decodeTime: -1024n },
      ]),
    ]);
    const f = out[1] as Fragment;
    expect(presentationTime(f, 2)).toBe(0);
    const again = read([initSegment(tracks), f.bytes])[1] as Fragment;
    expect(presentationTime(again, 2)).toBe(0);
  });

  it("measures a fragment's duration per track from the trun's sample durations", () => {
    const out = read([
      initSegment(tracks),
      fragment(1, [
        { trackId: 1, decodeTime: 0n, durations: [512, 512, 1024] },
        { trackId: 2, decodeTime: 0n, durations: [1024] },
      ]),
    ]);
    const f = out[1] as Fragment;
    expect(fragmentDuration(f, 1)).toBe(2048 / 12288);
    expect(fragmentDuration(f, 2)).toBe(1024 / 48000);
    expect(fragmentDuration(f, 3)).toBeNull();
  });

  it("takes tfhd's default sample duration, else trex's from the init", () => {
    const [video, audio] = tracks as [(typeof tracks)[0], (typeof tracks)[1]];
    const out = read([
      initSegment([{ ...video, defaultDuration: 256 }, audio]),
      fragment(1, [
        { trackId: 1, decodeTime: 0n, defaulted: { count: 4 } },
        { trackId: 2, decodeTime: 0n, defaulted: { count: 2, tfhd: 1024 } },
      ]),
    ]);
    const f = out[1] as Fragment;
    expect(fragmentDuration(f, 1)).toBe(1024 / 12288);
    expect(fragmentDuration(f, 2)).toBe(2048 / 48000);
  });

  it("tells whether a fragment starts on a keyframe from its first sample's flags", () => {
    const [, key, between, unsaid] = read([
      initSegment(tracks),
      fragment(1, [
        { trackId: 1, decodeTime: 0n, keyframe: true },
        { trackId: 2, decodeTime: 0n },
      ]),
      // ffmpeg's -frag_duration: a fragment between keyframes, its samples tfhd's non-sync default.
      fragment(2, [{ trackId: 1, decodeTime: 12288n, keyframe: false }]),
      // Nothing says: a keyframe, as every fragment ffmpeg cuts at keyframes only is.
      fragment(3, [{ trackId: 1, decodeTime: 24576n }]),
    ]) as Fragment[];
    expect(isKeyframe(key as Fragment, 1)).toBe(true);
    expect(isKeyframe(key as Fragment, 2)).toBe(true);
    expect(isKeyframe(between as Fragment, 1)).toBe(false);
    expect(isKeyframe(unsaid as Fragment, 1)).toBe(true);
    // A track the fragment doesn't carry starts nothing there.
    expect(isKeyframe(between as Fragment, 2)).toBe(false);
  });

  it("tells an H.264 keyframe that is an IDR from one that is only an intra picture", () => {
    // YouTube flags its scene cuts' I-frames as sync samples too (docs/streams.md "The pull").
    const [, scene, idr, between, unsaid] = read([
      initSegment(tracks),
      // An access unit delimiter, a recovery point SEI, a non-IDR slice.
      fragment(1, [{ trackId: 1, decodeTime: 0n, keyframe: true, nals: [9, 6, 1] }]),
      // A delimiter, SPS, PPS, an IDR slice.
      fragment(2, [{ trackId: 1, decodeTime: 12288n, keyframe: true, nals: [9, 7, 8, 5] }]),
      fragment(3, [{ trackId: 1, decodeTime: 24576n, keyframe: false, nals: [9, 1] }]),
      // A keyframe whose sample nothing locates.
      fragment(4, [{ trackId: 1, decodeTime: 36864n, keyframe: true }]),
    ]) as Fragment[];
    expect(keyframePicture(scene as Fragment, 1)).toBe("intra");
    expect(keyframePicture(idr as Fragment, 1)).toBe("idr");
    expect(keyframePicture(between as Fragment, 1)).toBeNull();
    expect(keyframePicture(unsaid as Fragment, 1)).toBeNull();
  });

  it("demotes an intra picture from keyframe, in its bytes too, and leaves an IDR one", () => {
    const [, scene, idr] = read([
      initSegment(tracks),
      fragment(1, [{ trackId: 1, decodeTime: 0n, keyframe: true, nals: [9, 6, 1] }]),
      fragment(2, [{ trackId: 1, decodeTime: 12288n, keyframe: true, nals: [9, 7, 8, 5] }]),
    ]) as Fragment[];
    const demoted = demoteKeyframe(scene as Fragment, 1);
    expect(isKeyframe(demoted, 1)).toBe(false);
    expect(isKeyframe(read([initSegment(tracks), demoted.bytes])[1] as Fragment, 1)).toBe(false);
    expect(demoteKeyframe(idr as Fragment, 1)).toBe(idr);
  });

  it("hides a demoted picture's recovery point, which Chrome starts decoding at whatever flags say", () => {
    // Its SEI made a type decoders skip (30), its size unchanged; an SEI of anything else stays.
    const [, scene] = read([
      initSegment(tracks),
      fragment(1, [{ trackId: 1, decodeTime: 0n, keyframe: true, nals: [9, 6, 6.5, 1] }]),
    ]) as Fragment[];
    const before = scene?.bytes as Buffer;
    const after = demoteKeyframe(scene as Fragment, 1).bytes;
    const headers = (b: Buffer) => [...b.subarray(b.length - 24)].filter((_, i) => i % 6 === 4);
    expect(headers(before)).toEqual([0x69, 0x06, 0x06, 0x61]);
    expect(headers(after)).toEqual([0x69, 0x1e, 0x06, 0x61]);
    expect(after.length).toBe(before.length);
  });

  it("shifts a fragment's decode times on every track, in its bytes too", () => {
    const out = read([
      initSegment(tracks),
      fragment(1, [
        { trackId: 1, decodeTime: 73728n },
        { trackId: 2, decodeTime: 288000n },
      ]),
    ]);
    const f = out[1] as Fragment;
    const back = shiftFragment(f, -2.5);
    expect(presentationTime(back, 1)).toBe(3.5);
    expect(presentationTime(back, 2)).toBe(3.5);
    expect(presentationTime(f, 1)).toBe(6);
    const reread = read([initSegment(tracks), back.bytes])[1] as Fragment;
    expect(presentationTime(reread, 1)).toBe(3.5);
    expect(presentationTime(shiftFragment(f, -100), 1)).toBe(0);
  });

  it("zeroes the bitrates an init states, so a restarted pull's init comes out the same", () => {
    const at = (bitrate: number) =>
      initSegment([
        { id: 1, kind: "vide", timescale: 90000, bitrate: bitrate * 25 },
        { id: 2, kind: "soun", timescale: 48000, bitrate },
      ]);
    const [first, restarted] = [at(161_234), at(158_765)];
    expect(first.equals(restarted)).toBe(false);
    expect(steadyInit(first).equals(steadyInit(restarted))).toBe(true);
    // Nothing else moves: the init is the one that states no bitrate at all.
    expect(steadyInit(first)).toEqual(at(0));
    expect(read([steadyInit(first)])[0]).toMatchObject({ kind: "init" });
  });

  it("refuses a fragment before any init", () => {
    expect(() => read([fragment(1, [{ trackId: 1, decodeTime: 0n }])])).toThrow(/before its init/);
  });
});
