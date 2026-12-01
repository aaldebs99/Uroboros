import {
  type Fragment,
  presentationTime,
  shiftFragment,
  steadyDuration,
} from "../transcode/fmp4.ts";

/** Where a fragment goes after the last when that one's own frames don't say how long it lasted. */
const DEFAULT_GAP = 2;
/**
 * How long a run of far fragments may span and still be an outlier, in seconds: Twitch's lone
 * outliers last a keyframe interval (about 2 s), which comes as up to three fragments now.
 */
const OUTLIER_SPAN = 2.5;

interface Held {
  f: Fragment;
  at: number;
}

/**
 * A live stream's timeline kept continuous (docs/streams.md). A source's timestamps can jump (a
 * site switching from an ad to the broadcast, a reset upstream), and a player places each part by
 * the times inside it, so a jump would break playback and stall the cutting of parts.
 *
 * Fragments come under a second long (the pull's low-latency partial segments), or shorter where
 * a keyframe cuts one. A fragment that starts more than `maxJump` from the last one is held, with
 * those that carry on from it: if one then carries on from before them, they were an outlier and
 * are dropped (seen on Twitch); once they span more than `OUTLIER_SPAN`, the stream really jumped,
 * and they, with every fragment after them, are moved to carry on the timeline: the first where
 * the last one let out ends. That end is its frames' (`steadyDuration`), not its own claim: ffmpeg
 * times a fragment's last sample by the next packet, so the one before a jump claims to last
 * until it.
 *
 * A restarted run is given `carryOn`, where the stored parts end: its first fragment is moved
 * exactly there. ffmpeg's offset only comes near it (the source's lead-in differs on every run),
 * and the player's engine stalls at the smallest gap.
 */
export class LiveTimeline {
  readonly #trackId: number;
  readonly #maxJump: number;
  #shift = 0;
  /** Where the last fragment let out starts and ends, on the kept timeline. */
  #last: number | null = null;
  #lastEnd: number | null = null;
  /** The last gap between fragments' starts: where one goes when its frames don't say. */
  #gap = DEFAULT_GAP;
  #held: Held[] = [];
  /** Where the first fragment goes, for a run that carries on stored parts. */
  #carryOn: number | null;

  constructor(o: { trackId: number; maxJump: number; carryOn?: number }) {
    this.#trackId = o.trackId;
    this.#maxJump = o.maxJump;
    this.#carryOn = o.carryOn ?? null;
  }

  /** The fragments to go on with, on the kept timeline: none while some are held, or several. */
  fix(f: Fragment): Fragment[] {
    const t = presentationTime(f, this.#trackId);
    if (t === null) return [this.#moved(f)];
    if (this.#carryOn !== null) {
      this.#shift = this.#carryOn - t;
      this.#carryOn = null;
    }
    const at = t + this.#shift;
    if (this.#held.length > 0) return this.#settle(f, at);
    if (this.#last !== null && Math.abs(at - this.#last) > this.#maxJump) {
      this.#held = [{ f, at }];
      return [];
    }
    return [this.#letOut(f, at)];
  }

  /** The held run, judged by the fragment after it. */
  #settle(f: Fragment, at: number): Fragment[] {
    const held = this.#held;
    const [first] = held;
    const latest = held.at(-1);
    if (first === undefined || latest === undefined) return this.fix(f);
    const last = this.#last ?? first.at;
    if (Math.abs(at - last) <= Math.abs(at - latest.at)) {
      this.#held = [];
      return this.fix(f);
    }
    held.push({ f, at });
    if (at - first.at < OUTLIER_SPAN) return [];
    // The stream jumped: the run carries on the timeline, and everything after it with it.
    this.#held = [];
    const jump = (this.#lastEnd ?? last + this.#gap) - first.at;
    this.#shift += jump;
    return held.map((h) => this.#letOut(h.f, h.at + jump));
  }

  #letOut(f: Fragment, at: number): Fragment {
    if (this.#last !== null && at > this.#last)
      this.#gap = Math.min(at - this.#last, this.#maxJump);
    this.#last = at;
    const lasts = steadyDuration(f, this.#trackId);
    this.#lastEnd = at + (lasts !== null && lasts <= this.#maxJump ? lasts : this.#gap);
    return this.#moved(f);
  }

  #moved(f: Fragment): Fragment {
    return this.#shift === 0 ? f : shiftFragment(f, this.#shift);
  }
}
