import { type Fragment, presentationTime, shiftFragment } from "../transcode/fmp4.ts";

/** A start this close to the last one's is the stream going on, whatever its gap said. */
const DEFAULT_GAP = 2;

/**
 * A live stream's timeline kept continuous (docs/streams.md). A source's timestamps can jump (a
 * site switching from an ad to the broadcast, a reset upstream), and a player places each part by
 * the times inside it, so a jump would break playback and stall the cutting of parts.
 *
 * Only where fragments start is trusted (ffmpeg times a fragment's last sample by the next packet,
 * so the one before an outlier claims to last until it). A fragment that starts more than
 * `maxJump` from the last one is held until the next comes: if that one carries on from before it,
 * it was a lone outlier and is dropped (seen on Twitch); if it carries on from the held one, the
 * stream really jumped, and both, with every fragment after them, are moved to carry on the
 * timeline.
 *
 * A restarted run is given `carryOn`, where the stored parts end: its first fragment is moved
 * exactly there. ffmpeg's offset only comes near it (the source's lead-in differs on every run),
 * and the player's engine stalls at the smallest gap.
 */
export class LiveTimeline {
  readonly #trackId: number;
  readonly #maxJump: number;
  #shift = 0;
  /** Where the last fragment let out starts, on the kept timeline, and its gap from the one before. */
  #last: number | null = null;
  #gap = DEFAULT_GAP;
  #held: { f: Fragment; at: number } | null = null;
  /** Where the first fragment goes, for a run that carries on stored parts. */
  #carryOn: number | null;

  constructor(o: { trackId: number; maxJump: number; carryOn?: number }) {
    this.#trackId = o.trackId;
    this.#maxJump = o.maxJump;
    this.#carryOn = o.carryOn ?? null;
  }

  /** The fragments to go on with, on the kept timeline: none while one is held, or two at once. */
  fix(f: Fragment): Fragment[] {
    const t = presentationTime(f, this.#trackId);
    if (t === null) return [this.#moved(f)];
    if (this.#carryOn !== null) {
      this.#shift = this.#carryOn - t;
      this.#carryOn = null;
    }
    const at = t + this.#shift;
    if (this.#held !== null) return this.#settle(this.#held, f, at);
    if (this.#last !== null && Math.abs(at - this.#last) > this.#maxJump) {
      this.#held = { f, at };
      return [];
    }
    return [this.#letOut(f, at)];
  }

  /** The held fragment, judged by the one after it. */
  #settle(held: { f: Fragment; at: number }, f: Fragment, at: number): Fragment[] {
    this.#held = null;
    const last = this.#last ?? held.at;
    const outlier = Math.abs(at - last) <= Math.abs(at - held.at);
    if (outlier) return this.fix(f);
    // The stream jumped: the held one carries on the timeline, and everything after it with it.
    const jump = last + this.#gap - held.at;
    this.#shift += jump;
    return [this.#letOut(held.f, held.at + jump), this.#letOut(f, at + jump)];
  }

  #letOut(f: Fragment, at: number): Fragment {
    if (this.#last !== null && at > this.#last)
      this.#gap = Math.min(at - this.#last, this.#maxJump);
    this.#last = at;
    return this.#moved(f);
  }

  #moved(f: Fragment): Fragment {
    return this.#shift === 0 ? f : shiftFragment(f, this.#shift);
  }
}
