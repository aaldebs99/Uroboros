/**
 * Reads ffmpeg's fragmented MP4 as it streams out (docs/transcoding.md): the init (ftyp + moov)
 * once, then each fragment (moof + mdat) with every track's decode time and first composition
 * offset, so a session can put fragments into the segments its playlist promised.
 */

export interface TrackInfo {
  /** The handler: "vide" or "soun". */
  kind: string;
  timescale: number;
  /** Its sample entry's type ("avc1", "mp4a"…); null when the init doesn't describe it. */
  codec: string | null;
}

export interface Init {
  kind: "init";
  bytes: Buffer;
  tracks: Map<number, TrackInfo>;
}

export interface TrafTiming {
  decodeTime: bigint;
  /** The first sample's composition offset, in the track's timescale. */
  cts: number;
  /** The samples' total duration in the track's timescale (0 when nothing says). */
  duration: number;
  /**
   * The same with its last sample counted as long as the one before: ffmpeg times a fragment's
   * last sample by the next packet, so the fragment before a jump claims to last until it.
   */
  steady: number;
  /** Whether its first sample is a sync sample (a keyframe); so when no flags say otherwise. */
  sync: boolean;
}

export interface Fragment {
  kind: "fragment";
  bytes: Buffer;
  trafs: Map<number, TrafTiming>;
  timescales: ReadonlyMap<number, number>;
}

interface Box {
  type: string;
  /** Offset of the body (after the header), relative to the buffer. */
  body: number;
  end: number;
}

function* children(buf: Buffer, start: number, end: number): Generator<Box> {
  let at = start;
  while (at + 8 <= end) {
    let size = buf.readUInt32BE(at);
    let header = 8;
    if (size === 1) {
      size = Number(buf.readBigUInt64BE(at + 8));
      header = 16;
    }
    if (size < header) return;
    yield { type: buf.toString("latin1", at + 4, at + 8), body: at + header, end: at + size };
    at += size;
  }
}

const child = (buf: Buffer, box: Box, type: string) =>
  [...children(buf, box.body, box.end)].find((b) => b.type === type);

/** Offset of a full box's field after version/flags, for v0 and v1 layouts. */
const field = (buf: Buffer, box: Box, v0: number, v1: number) =>
  box.body + (buf[box.body] === 1 ? v1 : v0);

function readTracks(moov: Buffer): Map<number, TrackInfo> {
  const tracks = new Map<number, TrackInfo>();
  for (const trak of children(moov, 8, moov.length)) {
    if (trak.type !== "trak") continue;
    const tkhd = child(moov, trak, "tkhd");
    const mdia = child(moov, trak, "mdia");
    const mdhd = mdia && child(moov, mdia, "mdhd");
    const hdlr = mdia && child(moov, mdia, "hdlr");
    if (!tkhd || !mdhd || !hdlr) continue;
    const [described] = sampleEntries(moov, trak);
    tracks.set(moov.readUInt32BE(field(moov, tkhd, 12, 20)), {
      kind: moov.toString("latin1", hdlr.body + 8, hdlr.body + 12),
      timescale: moov.readUInt32BE(field(moov, mdhd, 12, 20)),
      codec: described?.entry.type ?? null,
    });
  }
  return tracks;
}

/** Each track's default sample duration from the moov's trex boxes (mvex). */
function readTrexDurations(moov: Buffer): Map<number, number> {
  const durations = new Map<number, number>();
  const mvex = [...children(moov, 8, moov.length)].find((b) => b.type === "mvex");
  if (mvex === undefined) return durations;
  for (const trex of children(moov, mvex.body, mvex.end)) {
    if (trex.type !== "trex") continue;
    durations.set(moov.readUInt32BE(trex.body + 4), moov.readUInt32BE(trex.body + 12));
  }
  return durations;
}

/** tfhd's default sample duration (flag 0x08), after the optional fields before it. */
function tfhdDuration(buf: Buffer, tfhd: Box): number | null {
  const flags = buf.readUInt32BE(tfhd.body) & 0xffffff;
  if ((flags & 0x08) === 0) return null;
  const at = tfhd.body + 8 + (flags & 0x01 ? 8 : 0) + (flags & 0x02 ? 4 : 0);
  return buf.readUInt32BE(at);
}

/** tfhd's default sample flags (0x20), after the optional fields before it; null without. */
function tfhdFlags(buf: Buffer, tfhd: Box): number | null {
  const flags = buf.readUInt32BE(tfhd.body) & 0xffffff;
  if ((flags & 0x20) === 0) return null;
  const at =
    tfhd.body +
    8 +
    (flags & 0x01 ? 8 : 0) +
    (flags & 0x02 ? 4 : 0) +
    (flags & 0x08 ? 4 : 0) +
    (flags & 0x10 ? 4 : 0);
  return buf.readUInt32BE(at);
}

/** Sample flags' sample_is_non_sync_sample bit. */
const NON_SYNC = 0x10000;

/** A trun's per-sample fields in order, with their flags; each is 4 bytes. */
const SAMPLE_FIELDS = [0x100, 0x200, 0x400, 0x800] as const;

/**
 * A trun's first composition offset (0 without one) and its samples' total duration, or null
 * when the trun carries no durations (the defaults then say).
 */
interface Trun {
  cts: number;
  count: number;
  total: number | null;
  /** `total` with the last sample's duration replaced by the one before it (its own if alone). */
  steady: number | null;
  /** The first sample's flags: the trun's first-sample flags, else its own; null when neither. */
  firstFlags: number | null;
}

function readTrun(buf: Buffer, trun: Box): Trun {
  const flags = buf.readUInt32BE(trun.body) & 0xffffff;
  const count = buf.readUInt32BE(trun.body + 4);
  const firstAt = trun.body + 8 + (flags & 0x1 ? 4 : 0);
  const start = firstAt + (flags & 0x4 ? 4 : 0);
  const fields = SAMPLE_FIELDS.filter((f) => (flags & f) !== 0);
  const stride = fields.length * 4;
  const ctsAt = fields.indexOf(0x800) * 4;
  const flagsAt = fields.indexOf(0x400) * 4;
  let cts = 0;
  if (ctsAt >= 0 && count > 0) {
    cts = buf[trun.body] === 1 ? buf.readInt32BE(start + ctsAt) : buf.readUInt32BE(start + ctsAt);
  }
  let firstFlags: number | null = null;
  if (flags & 0x4) firstFlags = buf.readUInt32BE(firstAt);
  else if (flagsAt >= 0 && count > 0) firstFlags = buf.readUInt32BE(start + flagsAt);
  if ((flags & 0x100) === 0) return { cts, count, total: null, steady: null, firstFlags };
  let total = 0;
  for (let i = 0; i < count; i++) total += buf.readUInt32BE(start + i * stride);
  const lastOf = (i: number) => (i >= 0 ? buf.readUInt32BE(start + i * stride) : 0);
  const steady = count < 2 ? total : total - lastOf(count - 1) + lastOf(count - 2);
  return { cts, count, total, steady, firstFlags };
}

/** Every traf's timing; a negative decode time (encoder priming) is written back as 0. */
function readTrafs(moof: Buffer, defaults: ReadonlyMap<number, number>): Map<number, TrafTiming> {
  const trafs = new Map<number, TrafTiming>();
  for (const traf of children(moof, 8, moof.length)) {
    if (traf.type !== "traf") continue;
    const tfhd = child(moof, traf, "tfhd");
    const tfdt = child(moof, traf, "tfdt");
    if (!tfhd || !tfdt) continue;
    let decodeTime: bigint;
    if (moof[tfdt.body] === 1) {
      decodeTime = moof.readBigInt64BE(tfdt.body + 4);
      if (decodeTime < 0n) {
        moof.writeBigInt64BE(0n, tfdt.body + 4);
        decodeTime = 0n;
      }
    } else {
      decodeTime = BigInt(moof.readUInt32BE(tfdt.body + 4));
    }
    const trackId = moof.readUInt32BE(tfhd.body + 4);
    const trun = child(moof, traf, "trun");
    const run = trun
      ? readTrun(moof, trun)
      : { cts: 0, count: 0, total: 0, steady: 0, firstFlags: null };
    const each = tfhdDuration(moof, tfhd) ?? defaults.get(trackId) ?? 0;
    const first = run.firstFlags ?? tfhdFlags(moof, tfhd);
    trafs.set(trackId, {
      decodeTime,
      cts: run.cts,
      duration: run.total ?? run.count * each,
      steady: run.steady ?? run.count * each,
      sync: first === null || (first & NON_SYNC) === 0,
    });
  }
  return trafs;
}

/** Whether a fragment starts on a keyframe of the track; false when it has no samples of it. */
export function isKeyframe(f: Fragment, trackId: number): boolean {
  return f.trafs.get(trackId)?.sync ?? false;
}

/** A track's presentation time in a fragment, in seconds, or null if it has no samples there. */
export function presentationTime(f: Fragment, trackId: number): number | null {
  const traf = f.trafs.get(trackId);
  const timescale = f.timescales.get(trackId);
  if (traf === undefined || timescale === undefined) return null;
  return (Number(traf.decodeTime) + traf.cts) / timescale;
}

/** A track's duration in a fragment, in seconds, or null if it has no samples there or none say. */
export function fragmentDuration(f: Fragment, trackId: number): number | null {
  const traf = f.trafs.get(trackId);
  const timescale = f.timescales.get(trackId);
  if (traf === undefined || timescale === undefined || traf.duration === 0) return null;
  return traf.duration / timescale;
}

/**
 * How long a track's samples in a fragment really last, in seconds: its last sample counted as long
 * as the one before (`TrafTiming.steady`); null if it has none there or none say.
 */
export function steadyDuration(f: Fragment, trackId: number): number | null {
  const traf = f.trafs.get(trackId);
  const timescale = f.timescales.get(trackId);
  if (traf === undefined || timescale === undefined || traf.steady === 0) return null;
  return traf.steady / timescale;
}

/** H.264's IDR slice: the only picture a decoder can start from without the ones before. */
const NAL_IDR = 5;
/** H.264's SEI, the type of its message that says decoding can start there, and a type to skip. */
const NAL_SEI = 6;
const SEI_RECOVERY_POINT = 6;
const NAL_UNSPECIFIED = 30;

/** The offset of a trun's field after its data offset and first-sample flags, or -1 without it. */
function sampleFieldAt(buf: Buffer, trun: Box, field: (typeof SAMPLE_FIELDS)[number]): number {
  const flags = buf.readUInt32BE(trun.body) & 0xffffff;
  if ((flags & field) === 0) return -1;
  const start = trun.body + 8 + (flags & 0x1 ? 4 : 0) + (flags & 0x4 ? 4 : 0);
  return start + SAMPLE_FIELDS.filter((f) => (flags & f) !== 0).indexOf(field) * 4;
}

/**
 * Where a traf's first sample is in its fragment, and its size: the trun's data offset, from the
 * moof's start (default-base-is-moof, as ffmpeg writes), and its own size, else tfhd's default;
 * null when anything doesn't say.
 */
function firstSample(buf: Buffer, tfhd: Box, trun: Box): { at: number; end: number } | null {
  const tf = buf.readUInt32BE(tfhd.body) & 0xffffff;
  const flags = buf.readUInt32BE(trun.body) & 0xffffff;
  if ((tf & 0x020000) === 0 || (tf & 0x01) !== 0 || (flags & 0x1) === 0) return null;
  const at = buf.readInt32BE(trun.body + 8);
  const sizeAt = sampleFieldAt(buf, trun, 0x200);
  const defaultAt = tfhd.body + 8 + (tf & 0x01 ? 8 : 0) + (tf & 0x02 ? 4 : 0) + (tf & 0x08 ? 4 : 0);
  const size =
    sizeAt >= 0 ? buf.readUInt32BE(sizeAt) : tf & 0x10 ? buf.readUInt32BE(defaultAt) : null;
  return size === null || at < 0 || at + size > buf.length ? null : { at, end: at + size };
}

/** Whether an H.264 sample (NAL units after 4-byte lengths, as ffmpeg's muxer writes) has an IDR. */
function hasIdr(buf: Buffer, at: number, end: number): boolean {
  for (let p = at; p + 5 <= end; p += 4 + buf.readUInt32BE(p)) {
    if (((buf[p + 4] ?? 0) & 0x1f) === NAL_IDR) return true;
  }
  return false;
}

/**
 * Makes an H.264 sample's recovery point SEIs a type decoders skip (unspecified), in place and the
 * same size: Chrome starts decoding at a recovery point whatever the container's flags say.
 */
function hideRecoveryPoints(buf: Buffer, at: number, end: number): void {
  for (let p = at; p + 6 <= end; p += 4 + buf.readUInt32BE(p)) {
    const header = buf[p + 4] ?? 0;
    if ((header & 0x1f) === NAL_SEI && buf[p + 5] === SEI_RECOVERY_POINT) {
      buf[p + 4] = (header & 0xe0) | NAL_UNSPECIFIED;
    }
  }
}

/** Where a trun states its first sample's flags: its first-sample flags, else that sample's own. */
function firstFlagsAt(buf: Buffer, trun: Box): number {
  const flags = buf.readUInt32BE(trun.body) & 0xffffff;
  if (flags & 0x4) return trun.body + 8 + (flags & 0x1 ? 4 : 0);
  return sampleFieldAt(buf, trun, 0x400);
}

/** A track's first sample in a fragment: where it is, and where the trun states its flags. */
function firstPicture(
  f: Fragment,
  trackId: number,
): { at: number; end: number; flagsAt: number } | null {
  const moofEnd = f.bytes.readUInt32BE(0);
  for (const traf of children(f.bytes, 8, moofEnd)) {
    const tfhd = traf.type === "traf" ? child(f.bytes, traf, "tfhd") : undefined;
    const trun = traf.type === "traf" ? child(f.bytes, traf, "trun") : undefined;
    if (!tfhd || !trun || f.bytes.readUInt32BE(tfhd.body + 4) !== trackId) continue;
    const sample = firstSample(f.bytes, tfhd, trun);
    const flagsAt = firstFlagsAt(f.bytes, trun);
    return sample === null || flagsAt < 0 ? null : { ...sample, flagsAt };
  }
  return null;
}

/**
 * What an H.264 track's keyframe in a fragment is: an IDR, the one picture a decoder can start from
 * without those before, or only an intra picture (YouTube flags its scene cuts' I-frames as sync
 * samples too, docs/streams.md "The pull"). Null when the fragment starts on no keyframe of the
 * track, or nothing locates its sample.
 */
export function keyframePicture(f: Fragment, trackId: number): "idr" | "intra" | null {
  if (!isKeyframe(f, trackId)) return null;
  const picture = firstPicture(f, trackId);
  if (picture === null) return null;
  return hasIdr(f.bytes, picture.at, picture.end) ? "idr" : "intra";
}

/**
 * The fragment with its H.264 track's keyframe no longer one when it is an intra picture, not an
 * IDR, in its bytes too: its sync flag cleared, and its recovery point SEIs hidden, since Chrome
 * starts decoding at a recovery point whatever the flags say, and fails on the frames after one
 * that refer to frames before it. Unchanged when it is an IDR or nothing locates its sample.
 */
export function demoteKeyframe(f: Fragment, trackId: number): Fragment {
  if (keyframePicture(f, trackId) !== "intra") return f;
  const picture = firstPicture(f, trackId);
  if (picture === null) return f;
  const bytes = Buffer.from(f.bytes);
  bytes.writeUInt32BE((bytes.readUInt32BE(picture.flagsAt) | NON_SYNC) >>> 0, picture.flagsAt);
  hideRecoveryPoints(bytes, picture.at, picture.end);
  const trafs = new Map(f.trafs);
  const timing = trafs.get(trackId);
  if (timing !== undefined) trafs.set(trackId, { ...timing, sync: false });
  return { ...f, bytes, trafs };
}

/** Writes a track's decode time into its tfdt (v1: 64 bits, v0: 32 bits, held to them). */
function writeDecodeTime(buf: Buffer, tfdt: Box, value: bigint): void {
  if (buf[tfdt.body] === 1) buf.writeBigInt64BE(value, tfdt.body + 4);
  else buf.writeUInt32BE(Number(value > 0xffffffffn ? 0xffffffffn : value), tfdt.body + 4);
}

/**
 * The fragment moved by `seconds` on the timeline (never before 0): every track's decode time,
 * in its bytes too, since a player places a part by the times inside it. A live stream's pull
 * uses it to take out a jump in its source's timestamps (docs/streams.md).
 */
export function shiftFragment(f: Fragment, seconds: number): Fragment {
  const bytes = Buffer.from(f.bytes);
  const trafs = new Map(f.trafs);
  const moofEnd = bytes.readUInt32BE(0);
  for (const traf of children(bytes, 8, moofEnd)) {
    if (traf.type !== "traf") continue;
    const tfhd = child(bytes, traf, "tfhd");
    const tfdt = child(bytes, traf, "tfdt");
    if (!tfhd || !tfdt) continue;
    const trackId = bytes.readUInt32BE(tfhd.body + 4);
    const timing = trafs.get(trackId);
    const timescale = f.timescales.get(trackId);
    if (timing === undefined || timescale === undefined) continue;
    const moved = timing.decodeTime + BigInt(Math.round(seconds * timescale));
    const decodeTime = moved < 0n ? 0n : moved;
    writeDecodeTime(bytes, tfdt, decodeTime);
    trafs.set(trackId, { ...timing, decodeTime });
  }
  return { ...f, bytes, trafs };
}

/** Where a sample entry's boxes start in its body, after its fields: audio's 28 bytes, video's 78. */
const ENTRY_FIELDS: Partial<Record<string, number>> = { soun: 28, vide: 78 };

/** An MPEG-4 descriptor at `at` (ISO 14496-1): its tag, and where its body starts and ends. */
function descriptor(buf: Buffer, at: number): { tag: number; body: number; end: number } {
  let size = 0;
  let p = at + 1;
  for (let i = 0; i < 4; i++) {
    const b = buf[p++] ?? 0;
    size = (size << 7) | (b & 0x7f);
    if ((b & 0x80) === 0) break;
  }
  return { tag: buf[at] ?? 0, body: p, end: p + size };
}

/** Zeroes an esds's DecoderConfigDescriptor's buffer size and bitrates. */
function zeroEsdsRates(buf: Buffer, esds: Box): void {
  const es = descriptor(buf, esds.body + 4);
  if (es.tag !== 0x03) return;
  const flags = buf[es.body + 2] ?? 0;
  let at = es.body + 3;
  if (flags & 0x80) at += 2; // dependsOn_ES_ID
  if (flags & 0x40) at += 1 + (buf[at] ?? 0); // a URL
  if (flags & 0x20) at += 2; // OCR_ES_Id
  const config = descriptor(buf, at);
  // objectTypeIndication, streamType, then bufferSizeDB (3), maxBitrate (4), avgBitrate (4).
  if (config.tag === 0x04 && config.body + 13 <= config.end)
    buf.fill(0, config.body + 2, config.body + 13);
}

/** Each sample entry of a trak, with where its boxes start. */
function* sampleEntries(buf: Buffer, trak: Box): Generator<{ entry: Box; boxes: number }> {
  const mdia = child(buf, trak, "mdia");
  const hdlr = mdia && child(buf, mdia, "hdlr");
  const minf = mdia && child(buf, mdia, "minf");
  const stbl = minf && child(buf, minf, "stbl");
  const stsd = stbl && child(buf, stbl, "stsd");
  if (!hdlr || !stsd) return;
  const fields = ENTRY_FIELDS[buf.toString("latin1", hdlr.body + 8, hdlr.body + 12)];
  if (fields === undefined) return;
  for (const entry of children(buf, stsd.body + 8, stsd.end))
    yield { entry, boxes: entry.body + fields };
}

/**
 * The init with the bitrates its tracks state zeroed (esds, btrt), which are only informative:
 * ffmpeg's delay_moov measures them on the first fragment, so a restarted pull's init would never
 * match the stored one and every restart would start an init of its own (docs/streams.md).
 */
export function steadyInit(init: Buffer): Buffer {
  const out = Buffer.from(init);
  const traks = [...children(out, 0, out.length)]
    .filter((b) => b.type === "moov")
    .flatMap((moov) => [...children(out, moov.body, moov.end)].filter((b) => b.type === "trak"));
  for (const trak of traks) {
    for (const { entry, boxes } of sampleEntries(out, trak)) {
      for (const b of children(out, boxes, entry.end)) {
        if (b.type === "btrt") out.fill(0, b.body, Math.min(b.body + 12, b.end));
        if (b.type === "esds") zeroEsdsRates(out, b);
      }
    }
  }
  return out;
}

/** Splits a fragmented MP4 byte stream into its init and fragments, whatever the chunking. */
export class Fmp4Reader {
  #chunks: Buffer[] = [];
  #length = 0;
  #initParts: Buffer[] = [];
  #timescales: Map<number, number> | null = null;
  #defaultDurations = new Map<number, number>();
  #fragment: { parts: Buffer[]; trafs: Map<number, TrafTiming> } | null = null;

  push(chunk: Buffer): (Init | Fragment)[] {
    this.#chunks.push(chunk);
    this.#length += chunk.length;
    const out: (Init | Fragment)[] = [];
    for (let box = this.#take(); box !== null; box = this.#take()) {
      const done = this.#onBox(box);
      if (done !== null) out.push(done);
    }
    return out;
  }

  /** The next whole top-level box, or null until its bytes are all here. */
  #take(): Buffer | null {
    if (this.#length < 16 && (this.#length < 8 || this.#peek().readUInt32BE(0) === 1)) return null;
    const head = this.#peek();
    const small = head.readUInt32BE(0);
    const size = small === 1 ? Number(head.readBigUInt64BE(8)) : small;
    if (size < 8) throw new Error(`a malformed MP4 box (size ${String(size)})`);
    if (this.#length < size) return null;
    const all = Buffer.concat(this.#chunks, this.#length);
    this.#chunks = size < all.length ? [all.subarray(size)] : [];
    this.#length -= size;
    return Buffer.from(all.subarray(0, size));
  }

  #peek(): Buffer {
    const first = this.#chunks[0] as Buffer;
    return first.length >= 16 || this.#chunks.length === 1
      ? first
      : Buffer.concat(this.#chunks, Math.min(this.#length, 16));
  }

  #onBox(box: Buffer): Init | Fragment | null {
    const type = box.toString("latin1", 4, 8);
    if (this.#timescales === null) {
      this.#initParts.push(box);
      if (type === "moof" || type === "mdat") throw new Error("a fragment before its init");
      if (type !== "moov") return null;
      const tracks = readTracks(box);
      this.#timescales = new Map([...tracks].map(([id, t]) => [id, t.timescale]));
      this.#defaultDurations = readTrexDurations(box);
      return { kind: "init", bytes: Buffer.concat(this.#initParts), tracks };
    }
    if (type === "moof") {
      this.#fragment = { parts: [box], trafs: readTrafs(box, this.#defaultDurations) };
    } else if (this.#fragment !== null) this.#fragment.parts.push(box);
    if (type !== "mdat" || this.#fragment === null) return null;
    const { parts, trafs } = this.#fragment;
    this.#fragment = null;
    return { kind: "fragment", bytes: Buffer.concat(parts), trafs, timescales: this.#timescales };
  }
}
