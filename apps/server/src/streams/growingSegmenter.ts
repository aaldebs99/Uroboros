import {
  type Fragment,
  fragmentDuration,
  isKeyframe,
  presentationTime,
} from "../transcode/fmp4.ts";

/**
 * The longest a part may be, in targets: past it, its next fragment's start is not to be trusted,
 * and a part goes no longer without a keyframe.
 */
const MAX_PART_TARGETS = 10;

/** A keyframe this close before the target still cuts there (timestamp rounding). */
const EPSILON = 0.001;

/**
 * The least share of the part target a piece may last but on a keyframe or last in its part
 * (draft-pantos-hls-rfc8216bis 4.4.4.9), which Apple's player holds a playlist to.
 */
const SHORTEST_PIECE = 0.85;

/** Seconds kept to the microsecond, as a playlist writes them. */
const micro = (s: number): number => Math.round(s * 1e6) / 1e6;

/** A finished part of a stream: where it starts on the stream's timeline, how long it lasts. */
export interface GrowingSegment {
  start: number;
  duration: number;
  bytes: Buffer;
}

/**
 * A fragment kept in the part in progress: a live stream's low-latency partial segment, listed as
 * it comes (EXT-X-PART), before its part finishes.
 */
export interface Piece {
  /** Which part of this segmenter's it is in, counted from 0. */
  segment: number;
  /** Its place in that part, counted from 0. */
  part: number;
  start: number;
  /** Its own duration, held to a couple of targets as a last fragment's is. */
  duration: number;
  /** Whether it starts on a keyframe, where a player can start decoding. */
  independent: boolean;
  bytes: Buffer;
}

export interface GrowingSegmenterOptions {
  /** The track whose fragments start on keyframes: the video, or the audio of an audio stream. */
  trackId: number;
  /** The shortest part, in seconds: a part ends at the first keyframe at least this far in. */
  target: number;
  /**
   * The first part's shortest length, each next one's twice the last until `target`, so a period
   * plays from a short first part while the pull gets ahead (a video on demand's). Unset: every
   * part `target`.
   */
  rampFrom?: number;
  /**
   * A live stream's part target (EXT-X-PART-INF): a piece shorter than 85% of it that starts on no
   * keyframe (the end of a keyframe interval that doesn't split into whole pieces, Twitch's 2 s in
   * 0.917, 0.917 and 0.166 s) ends its part at the next keyframe, so it is its part's last, as HLS
   * asks. Unset (a video on demand's): parts end only `target` seconds in.
   */
  pieceTarget?: number;
}

/**
 * Cuts a stream's fragmented MP4 into parts as it comes (docs/streams.md). Unlike a playback
 * session's segmenter it knows no boundaries in advance: ffmpeg starts a fragment at every
 * keyframe (and, for a video on demand, every second between them too), so a part starts at a
 * keyframe and ends at the first that is `target` seconds or more in (or, with `pieceTarget`, the
 * first after a short piece), finished as soon as that keyframe's fragment comes. `end()` finishes
 * the last.
 */
export class GrowingSegmenter {
  readonly #o: GrowingSegmenterOptions;
  /** The part in progress's shortest length. */
  #partTarget: number;
  #start: number | null = null;
  /** The last reference fragment's start, and where it ends. */
  #lastT = 0;
  #end = 0;
  #parts: Buffer[] = [];
  /** Parts begun, and pieces kept in the one in progress. */
  #segments = 0;
  #pieces = 0;
  /** Another track's fragments since the last piece, which go out with the next. */
  #between: Buffer[] = [];
  /** The last piece was too short to be anything but its part's last (`pieceTarget`). */
  #endsPart = false;
  /** The fragment the last `push` kept, as a piece; null when it kept none. */
  lastPiece: Piece | null = null;

  constructor(options: GrowingSegmenterOptions) {
    this.#o = options;
    this.#partTarget = Math.min(options.rampFrom ?? options.target, options.target);
  }

  push(f: Fragment): GrowingSegment[] {
    this.lastPiece = null;
    const t = presentationTime(f, this.#o.trackId);
    if (t === null) {
      // Another track's samples (audio between video keyframes) go with the part they come in.
      if (this.#start !== null) {
        this.#parts.push(f.bytes);
        this.#between.push(f.bytes);
      }
      return [];
    }
    const keyframe = isKeyframe(f, this.#o.trackId);
    const cut = this.#cutAt(t, keyframe);
    const finished = cut === null ? null : this.#finish(cut.at);
    if (this.#start === null) {
      // A part starts on a keyframe: what comes before one has nothing to decode from.
      if (!keyframe && cut?.full !== true) return finished === null ? [] : [finished];
      this.#start = t;
      this.#segments++;
      this.#pieces = 0;
    }
    this.#parts.push(f.bytes);
    this.#lastT = t;
    // A last fragment's duration is only a claim (an abrupt end can leave a wild one): held to a
    // couple of targets.
    const duration = Math.min(fragmentDuration(f, this.#o.trackId) ?? 0, 2 * this.#o.target);
    this.#end = t + duration;
    this.lastPiece = {
      segment: this.#segments - 1,
      part: this.#pieces++,
      start: micro(t),
      duration: micro(duration),
      independent: keyframe,
      bytes: this.#between.length === 0 ? f.bytes : Buffer.concat([...this.#between, f.bytes]),
    };
    this.#between = [];
    const pieceTarget = this.#o.pieceTarget;
    this.#endsPart =
      pieceTarget !== undefined && !keyframe && duration < SHORTEST_PIECE * pieceTarget;
    return finished === null ? [] : [finished];
  }

  /**
   * Where the part in progress ends, a fragment at `t` coming: at it when it is a keyframe far
   * enough in, or ten targets in without one (`full`: the next part goes on from this fragment,
   * though it starts on no keyframe, so none is held in memory for good); where it ended when the
   * timeline goes back, so none stays open for good. Null when it goes on, or none began.
   */
  #cutAt(t: number, keyframe: boolean): { at: number; full: boolean } | null {
    const start = this.#start;
    if (start === null) return null;
    if (t + EPSILON < this.#lastT) return { at: Math.max(this.#end, start), full: false };
    if (keyframe && (this.#endsPart || t + EPSILON >= start + this.#partTarget)) {
      return { at: t, full: false };
    }
    if (t + EPSILON >= start + MAX_PART_TARGETS * this.#o.target) return { at: t, full: true };
    return null;
  }

  /** The part in progress, ended where its last fragment does; null when none began. */
  end(): GrowingSegment | null {
    return this.#start === null ? null : this.#finish(Math.max(this.#end, this.#start));
  }

  /** Finishes the part in progress at `at`, leaving none open. */
  #finish(at: number): GrowingSegment {
    const start = this.#start as number;
    const segment = {
      start: micro(start),
      // A jump nothing caught can't make a part last for hours: a playlist's target follows it.
      duration: micro(Math.min(at - start, MAX_PART_TARGETS * this.#o.target)),
      bytes: Buffer.concat(this.#parts),
    };
    this.#start = null;
    this.#parts = [];
    this.#between = [];
    this.#endsPart = false;
    this.#partTarget = Math.min(this.#partTarget * 2, this.#o.target);
    return segment;
  }
}
