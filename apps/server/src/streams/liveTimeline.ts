import {
  type Fragment,
  fragmentDuration,
  presentationTime,
  shiftFragment,
} from "../transcode/fmp4.ts";

/**
 * A live stream's timeline kept continuous (docs/streams.md). A source's timestamps can jump (a
 * site switching from an ad to the broadcast, a reset upstream), and a player places each part by
 * the times inside it, so a jump would break playback and stall the cutting of parts. A fragment
 * that starts more than `maxJump` seconds from where the last one ended is moved to carry on from
 * there, and every fragment after it by as much.
 */
export class LiveTimeline {
  readonly #trackId: number;
  readonly #maxJump: number;
  #shift = 0;
  #expected: number | null = null;
  /** The last fragment duration that looked real, for one that doesn't. */
  #lastDuration: number | null = null;

  constructor(o: { trackId: number; maxJump: number }) {
    this.#trackId = o.trackId;
    this.#maxJump = o.maxJump;
  }

  /** The fragment on the continuous timeline. */
  fix(f: Fragment): Fragment {
    const t = presentationTime(f, this.#trackId);
    if (t !== null) {
      let at = t + this.#shift;
      if (this.#expected !== null && Math.abs(at - this.#expected) > this.#maxJump) {
        this.#shift += this.#expected - at;
        at = this.#expected;
      }
      // ffmpeg times a fragment's last sample by the next packet, so the fragment before an
      // outlier claims to last until it: only a plausible duration says where the next starts.
      const claimed = fragmentDuration(f, this.#trackId);
      const plausible = claimed !== null && claimed <= this.#maxJump ? claimed : null;
      if (plausible !== null) this.#lastDuration = plausible;
      const duration = plausible ?? this.#lastDuration;
      this.#expected = duration === null ? null : at + duration;
    }
    return this.#shift === 0 ? f : shiftFragment(f, this.#shift);
  }
}
