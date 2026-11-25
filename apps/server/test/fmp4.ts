/**
 * A tiny fragmented-MP4 writer for tests: just the boxes the transcoder's reader looks at (an
 * init with tracks and timescales, fragments with per-track decode times and the first sample's
 * composition offset), so tests need no real ffmpeg output.
 */

function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function box(type: string, ...payload: Buffer[]): Buffer {
  const body = Buffer.concat(payload);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, "latin1"), body]);
}

function fullBox(type: string, version: number, flags: number, ...payload: Buffer[]): Buffer {
  return box(type, u32(((version & 0xff) << 24) | (flags & 0xffffff)), ...payload);
}

export interface TestTrack {
  id: number;
  kind: "vide" | "soun";
  timescale: number;
  /** A sample duration for the moov's trex, which a trun without durations falls back on. */
  defaultDuration?: number;
}

function trak(t: TestTrack): Buffer {
  // tkhd v0: creation, modification, track id, reserved, duration, then 60 bytes we leave zero.
  const tkhd = fullBox("tkhd", 0, 3, u32(0), u32(0), u32(t.id), u32(0), u32(0), Buffer.alloc(60));
  // mdhd v0: creation, modification, timescale, duration, language + pre_defined.
  const mdhd = fullBox("mdhd", 0, 0, u32(0), u32(0), u32(t.timescale), u32(0), u32(0));
  const hdlr = fullBox("hdlr", 0, 0, u32(0), Buffer.from(t.kind, "latin1"), Buffer.alloc(13));
  return box("trak", tkhd, box("mdia", mdhd, hdlr));
}

/** ftyp + moov for these tracks. */
export function initSegment(tracks: TestTrack[]): Buffer {
  const ftyp = box(
    "ftyp",
    Buffer.from("isom", "latin1"),
    u32(512),
    Buffer.from("iso6mp41", "latin1"),
  );
  // trex: track id, sample description index, sample duration, size and flags.
  const trexes = tracks.flatMap((t) =>
    t.defaultDuration === undefined
      ? []
      : [fullBox("trex", 0, 0, u32(t.id), u32(1), u32(t.defaultDuration), u32(0), u32(0))],
  );
  return Buffer.concat([
    ftyp,
    box(
      "moov",
      fullBox("mvhd", 0, 0, Buffer.alloc(96)),
      ...tracks.map(trak),
      ...(trexes.length === 0 ? [] : [box("mvex", ...trexes)]),
    ),
  ]);
}

export interface TestTraf {
  trackId: number;
  /** Decode time in the track's timescale; negative values are written as two's complement. */
  decodeTime: bigint;
  /** The first sample's composition offset (signed, trun v1). */
  cts?: number;
  /** Each sample's duration, written in the trun (one sample of 1000 by default). */
  durations?: number[];
  /** Instead, this many samples without durations: tfhd's default if given, else trex's. */
  defaulted?: { count: number; tfhd?: number };
}

function signed(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n);
  return b;
}

function traf(t: TestTraf): Buffer {
  // tfhd flags: default-base-is-moof (0x020000), plus a default sample duration (0x08).
  const tfhd =
    t.defaulted?.tfhd === undefined
      ? fullBox("tfhd", 0, 0x020000, u32(t.trackId))
      : fullBox("tfhd", 0, 0x020008, u32(t.trackId), u32(t.defaulted.tfhd));
  const time = Buffer.alloc(8);
  time.writeBigInt64BE(t.decodeTime);
  const tfdt = fullBox("tfdt", 1, 0, time);
  const cts = (i: number) => signed(i === 0 ? (t.cts ?? 0) : 0);
  // trun flags: data offset (0x1), sample durations (0x100), composition offsets (0x800).
  const trun =
    t.defaulted === undefined
      ? fullBox(
          "trun",
          1,
          0x000901,
          u32((t.durations ?? [1000]).length),
          u32(0),
          ...(t.durations ?? [1000]).flatMap((d, i) => [u32(d), cts(i)]),
        )
      : fullBox(
          "trun",
          1,
          0x000801,
          u32(t.defaulted.count),
          u32(0),
          ...Array.from({ length: t.defaulted.count }, (_, i) => cts(i)),
        );
  return box("traf", tfhd, tfdt, trun);
}

/** moof + mdat: one traf per track, with a tfdt (v1) and a trun (one sample of 1000 by default). */
export function fragment(seq: number, trafs: TestTraf[], payload = Buffer.from("data")): Buffer {
  const parts = trafs.map(traf);
  return Buffer.concat([
    box("moof", fullBox("mfhd", 0, 0, u32(seq)), ...parts),
    box("mdat", payload),
  ]);
}

/**
 * A whole fragmented MP4 as ffmpeg would write it to stdout: the init (video at timescale 1000,
 * audio at 48000), then one fragment per keyframe time (seconds), audio alongside.
 */
export function fmp4Stream(keyframes: number[]): Buffer {
  const init = initSegment([
    { id: 1, kind: "vide", timescale: 1000 },
    { id: 2, kind: "soun", timescale: 48000 },
  ]);
  const frags = keyframes.map((t, i) =>
    fragment(i + 1, [
      { trackId: 1, decodeTime: BigInt(Math.round(t * 1000)) },
      { trackId: 2, decodeTime: BigInt(Math.round(t * 48000)) },
    ]),
  );
  return Buffer.concat([init, ...frags]);
}
