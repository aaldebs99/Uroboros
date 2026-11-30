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

function u16(n: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n);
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
  /**
   * Writes a sample description that states this bitrate (an esds and a btrt for audio, a btrt for
   * video), as ffmpeg's delay_moov does, measured on the first fragment.
   */
  bitrate?: number;
  /** Writes a sample description of this video codec ("avc1" unless said), bitrate or not. */
  codec?: string;
}

/** An MPEG-4 descriptor, its size in the 4-byte form ffmpeg writes. */
function descriptor(tag: number, ...payload: Buffer[]): Buffer {
  const body = Buffer.concat(payload);
  return Buffer.concat([Buffer.from([tag, 0x80, 0x80, 0x80, body.length]), body]);
}

/** stsd with one AAC or video sample entry (H.264 unless `codec` says) stating `bitrate`. */
function stsd(kind: "vide" | "soun", bitrate: number, codec = "avc1"): Buffer {
  const btrt = box("btrt", u32(bitrate >> 3), u32(bitrate), u32(bitrate));
  const entry =
    kind === "soun"
      ? box(
          "mp4a",
          // reserved, data reference index, reserved, channels, sample size, 2 more, sample rate
          Buffer.alloc(6),
          u16(1),
          Buffer.alloc(8),
          u16(2),
          u16(16),
          u32(0),
          u32(48000 * 65536),
          fullBox(
            "esds",
            0,
            0,
            descriptor(
              0x03,
              u16(2),
              Buffer.from([0]),
              descriptor(
                0x04,
                Buffer.from([0x40, 0x15]),
                u32(bitrate >> 3).subarray(1),
                u32(bitrate),
                u32(bitrate),
                descriptor(0x05, Buffer.from([0x11, 0x90])),
              ),
              descriptor(0x06, Buffer.from([0x02])),
            ),
          ),
          btrt,
        )
      : box(
          codec,
          // reserved, data reference index, 16 more, width, height, resolutions, 4, frame
          // count, compressor name, depth, pre-defined
          Buffer.alloc(6),
          u16(1),
          Buffer.alloc(16),
          u16(1280),
          u16(720),
          u32(0x00480000),
          u32(0x00480000),
          u32(0),
          u16(1),
          Buffer.alloc(32),
          u16(0x18),
          u16(0xffff),
          btrt,
        );
  return fullBox("stsd", 0, 0, u32(1), entry);
}

function trak(t: TestTrack): Buffer {
  // tkhd v0: creation, modification, track id, reserved, duration, then 60 bytes we leave zero.
  const tkhd = fullBox("tkhd", 0, 3, u32(0), u32(0), u32(t.id), u32(0), u32(0), Buffer.alloc(60));
  // mdhd v0: creation, modification, timescale, duration, language + pre_defined.
  const mdhd = fullBox("mdhd", 0, 0, u32(0), u32(0), u32(t.timescale), u32(0), u32(0));
  const hdlr = fullBox("hdlr", 0, 0, u32(0), Buffer.from(t.kind, "latin1"), Buffer.alloc(13));
  const minf =
    t.bitrate === undefined && t.codec === undefined
      ? []
      : [box("minf", box("stbl", stsd(t.kind, t.bitrate ?? 0, t.codec)))];
  return box("trak", tkhd, box("mdia", mdhd, hdlr, ...minf));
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
  /**
   * Sample flags as ffmpeg writes them (unset: none at all): tfhd's default says "not a sync
   * sample", and a fragment that starts on a keyframe says so of its first sample in the trun.
   */
  keyframe?: boolean;
  /**
   * Its first sample's H.264 NAL unit types, written into the mdat as ffmpeg writes them (4-byte
   * lengths), its size and where it starts in the trun. An SEI (6) is a recovery point's, as
   * YouTube puts on its scene cuts' I-frames; 6.5 is an SEI of user data.
   */
  nals?: number[];
}

/** An H.264 sample of these NAL unit types: each a 4-byte length, its header byte and one more. */
function sampleOf(nals: number[]): Buffer {
  return Buffer.concat(
    nals.map((n) => {
      const type = Math.floor(n);
      // An SEI's next byte is its first message's type: 6 a recovery point, 5 user data.
      const next = type !== 6 ? 0 : n === 6 ? 6 : 5;
      return Buffer.concat([u32(2), Buffer.from([(type === 6 ? 0 : 0x60) | type, next])]);
    }),
  );
}

/** ffmpeg's flags: tfhd's default (depends on others, not a sync sample) and a keyframe's own. */
const NON_SYNC_DEFAULT = 0x01010000;
const KEYFRAME_FIRST = 0x02000000;

function signed(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n);
  return b;
}

function tfhdOf(t: TestTraf): Buffer {
  // tfhd flags: default-base-is-moof (0x020000), plus a default sample duration (0x08) and
  // default sample flags (0x20), in that order.
  const duration = t.defaulted?.tfhd;
  const flags =
    0x020000 | (duration === undefined ? 0 : 0x08) | (t.keyframe === undefined ? 0 : 0x20);
  return fullBox(
    "tfhd",
    0,
    flags,
    u32(t.trackId),
    ...(duration === undefined ? [] : [u32(duration)]),
    ...(t.keyframe === undefined ? [] : [u32(NON_SYNC_DEFAULT)]),
  );
}

function traf(t: TestTraf, dataOffset = 0): Buffer {
  const time = Buffer.alloc(8);
  time.writeBigInt64BE(t.decodeTime);
  const tfdt = fullBox("tfdt", 1, 0, time);
  const cts = (i: number) => signed(i === 0 ? (t.cts ?? 0) : 0);
  // trun flags: data offset (0x1), first sample flags (0x4), sample durations (0x100), sizes
  // (0x200, the first sample's only), composition offsets (0x800).
  const first =
    t.keyframe === true ? { flag: 0x4, field: [u32(KEYFRAME_FIRST)] } : { flag: 0, field: [] };
  const sized = t.nals === undefined ? 0 : 0x200;
  const size = (i: number) =>
    t.nals === undefined ? [] : [u32(i === 0 ? sampleOf(t.nals).length : 0)];
  const trun =
    t.defaulted === undefined
      ? fullBox(
          "trun",
          1,
          0x000901 | first.flag | sized,
          u32((t.durations ?? [1000]).length),
          u32(dataOffset),
          ...first.field,
          ...(t.durations ?? [1000]).flatMap((d, i) => [u32(d), ...size(i), cts(i)]),
        )
      : fullBox(
          "trun",
          1,
          0x000801 | first.flag,
          u32(t.defaulted.count),
          u32(0),
          ...first.field,
          ...Array.from({ length: t.defaulted.count }, (_, i) => cts(i)),
        );
  return box("traf", tfhdOf(t), tfdt, trun);
}

/**
 * moof + mdat: one traf per track, with a tfdt (v1) and a trun (one sample of 1000 by default);
 * the mdat holds the trafs' `nals` samples, in order, else `payload`.
 */
export function fragment(seq: number, trafs: TestTraf[], payload = Buffer.from("data")): Buffer {
  const samples = trafs.map((t) => (t.nals === undefined ? Buffer.alloc(0) : sampleOf(t.nals)));
  const moof = (offsets: number[]) =>
    box("moof", fullBox("mfhd", 0, 0, u32(seq)), ...trafs.map((t, i) => traf(t, offsets[i])));
  // Each sample's offset from the moof's start: past the moof, the mdat's header, those before.
  const before = moof([]).length + 8;
  const offsets = samples.map((_, i) => before + Buffer.concat(samples.slice(0, i)).length);
  const data = samples.some((b) => b.length > 0) ? Buffer.concat(samples) : payload;
  return Buffer.concat([moof(offsets), box("mdat", data)]);
}

/**
 * A whole fragmented MP4 as ffmpeg would write it to stdout: the init (video at timescale 1000,
 * audio at 48000; its sample descriptions stating `bitrate`, if given), then one fragment per
 * keyframe time (seconds), audio alongside; each video fragment lasts 1 s, or `lasting`. With
 * `scenes`, the video is described as H.264 and every video fragment says its first sample is a
 * sync sample and carries its NAL units: an IDR, but at those times an I-frame that isn't one, as
 * YouTube flags its scene cuts.
 */
export function fmp4Stream(
  keyframes: number[],
  o: { bitrate?: number; scenes?: number[]; lasting?: number } = {},
): Buffer {
  const rate = o.bitrate === undefined ? {} : { bitrate: o.bitrate };
  const h264 = o.scenes === undefined ? {} : { codec: "avc1" };
  const init = initSegment([
    { id: 1, kind: "vide", timescale: 1000, ...rate, ...h264 },
    { id: 2, kind: "soun", timescale: 48000, ...rate },
  ]);
  const pictures = (t: number) =>
    o.scenes === undefined
      ? {}
      : { keyframe: true, nals: o.scenes.includes(t) ? [9, 6, 1] : [9, 7, 8, 5] };
  const frags = keyframes.map((t, i) =>
    fragment(i + 1, [
      {
        trackId: 1,
        decodeTime: BigInt(Math.round(t * 1000)),
        ...(o.lasting === undefined ? {} : { durations: [Math.round(o.lasting * 1000)] }),
        ...pictures(t),
      },
      { trackId: 2, decodeTime: BigInt(Math.round(t * 48000)) },
    ]),
  );
  return Buffer.concat([init, ...frags]);
}
