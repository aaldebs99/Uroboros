import { type Fragment, fragmentDuration, presentationTime } from "../transcode/fmp4.ts";

/** The longest a part may be, in targets: past it, its next fragment's start is not to be trusted. */
const MAX_PART_TARGETS = 10;

/** A keyframe this close before the target still cuts there (timestamp rounding). */
const EPSILON = 0.001;

/** Seconds kept to the microsecond, as a playlist writes them. */
const micro = (s: number): number => Math.round(s * 1e6) / 1e6;

/** A finished part of a stream: where it starts on the stream's timeline, how long it lasts. */
export interface GrowingSegment {
  start: number;
  duration: number;
  bytes: Buffer;
}

export interface GrowingSegmenterOptions {
  /** The track whose fragments start on keyframes: the video, or the audio of an audio stream. */
  trackId: number;
  /** The shortest part, in seconds: a part ends at the first keyframe at least this far in. */
  target: number;
}

/**
 * Cuts a stream's fragmented MP4 into parts as it comes (docs/streams.md). Unlike a playback
 * session's segmenter it knows no boundaries in advance: ffmpeg starts a fragment at every
 * keyframe, so a part starts at one and ends at the first that is `target` seconds or more in. A
 * part is finished when the next begins; `end()` finishes the last.
 */
export class GrowingSegmenter {
  readonly #o: GrowingSegmenterOptions;
  #start: number | null = null;
  /** The last reference fragment's start, and where it ends. */
  #lastT = 0;
  #end = 0;
  #parts: Buffer[] = [];

  constructor(options: GrowingSegmenterOptions) {
    this.#o = options;
  }

  push(f: Fragment): GrowingSegment[] {
    const t = presentationTime(f, this.#o.trackId);
    if (t === null) {
      // Another track's samples (audio between video keyframes) go with the part they come in.
      if (this.#start !== null) this.#parts.push(f.bytes);
      return [];
    }
    // A timeline that goes back closes the part where it ended, so no part stays open for good.
    const back = this.#start !== null && t + EPSILON < this.#lastT;
    const done = back || (this.#start !== null && t + EPSILON >= this.#start + this.#o.target);
    const finished = done ? this.#finish(back ? Math.max(this.#end, this.#start ?? t) : t) : null;
    if (this.#start === null) this.#start = t;
    this.#parts.push(f.bytes);
    this.#lastT = t;
    // A last fragment's duration is only a claim (an abrupt end can leave a wild one): held to a
    // couple of targets.
    const duration = Math.min(fragmentDuration(f, this.#o.trackId) ?? 0, 2 * this.#o.target);
    this.#end = t + duration;
    return finished === null ? [] : [finished];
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
    return segment;
  }
}
