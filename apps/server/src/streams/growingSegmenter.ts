import { type Fragment, fragmentDuration, presentationTime } from "../transcode/fmp4.ts";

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
    const done = this.#start !== null && t + EPSILON >= this.#start + this.#o.target;
    const finished = done ? this.#finish(t) : null;
    if (this.#start === null) this.#start = t;
    this.#parts.push(f.bytes);
    this.#end = t + (fragmentDuration(f, this.#o.trackId) ?? 0);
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
      duration: micro(at - start),
      bytes: Buffer.concat(this.#parts),
    };
    this.#start = null;
    this.#parts = [];
    return segment;
  }
}
