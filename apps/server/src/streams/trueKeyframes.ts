import {
  demoteKeyframe,
  type Fragment,
  type Init,
  keyframePicture,
  presentationTime,
} from "../transcode/fmp4.ts";

/** The sample entries of H.264, whose pictures `keyframePicture` reads. */
const H264 = new Set(["avc1", "avc3"]);

/**
 * How recent an IDR has to be for an intra keyframe to be taken for a scene cut, in seconds:
 * YouTube's IDRs come every few seconds, its scene cuts' I-frames between them. A stream with none
 * for longer (an open GOP, whose only IDR is its first picture) has only its intra keyframes to cut
 * parts at and to seek from, so it keeps them.
 */
const RECENT_IDR_S = 12;

/**
 * A stream's H.264 keyframes made ones a browser can start decoding at (docs/streams.md "The
 * pull"): an intra keyframe soon after an IDR, a scene cut YouTube flags as one though the frames
 * after it refer to frames before, is demoted (`demoteKeyframe`). One with no IDR in the last
 * while, or before any, stays.
 */
export class TrueKeyframes {
  readonly #trackId: number;
  #lastIdr: number | null = null;

  constructor(trackId: number) {
    this.#trackId = trackId;
  }

  fix(f: Fragment): Fragment {
    const picture = keyframePicture(f, this.#trackId);
    const t = presentationTime(f, this.#trackId);
    if (picture === null || t === null) return f;
    if (picture === "idr") {
      this.#lastIdr = t;
      return f;
    }
    const since = this.#lastIdr === null ? null : t - this.#lastIdr;
    return since !== null && since >= 0 && since <= RECENT_IDR_S
      ? demoteKeyframe(f, this.#trackId)
      : f;
  }
}

/** The keyframes of `init`'s track `trackId` made true, or null when it isn't H.264 (or unsaid). */
export function trueKeyframes(init: Init, trackId: number): TrueKeyframes | null {
  const codec = init.tracks.get(trackId)?.codec ?? null;
  return codec !== null && H264.has(codec) ? new TrueKeyframes(trackId) : null;
}
