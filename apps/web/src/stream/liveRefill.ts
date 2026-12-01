/**
 * A low-latency live stream kept playing (docs/streams.md "Low latency"). Its source's segments
 * come whole (Twitch's every 2 s), so the player plays about one of them behind the newest piece,
 * and a late one runs it dry. Going on the moment the next arrives would leave it as dry before the
 * one after, stalling again every burst: instead it holds (at rate 0, so the controls still say it
 * plays) until a few seconds are buffered, then goes on at the viewer's own speed. A player making no progress at all for a while (one
 * whose engine gave up when the server went away a moment) is reloaded, and so is one that loaded
 * nothing (a reload while the server was still away): paused only because its autoplay waits on
 * data, it would otherwise stay dark.
 */

/** What this needs of the stream's video: where it plays, what is buffered, its rate. */
export interface LiveMedia extends EventTarget {
  currentTime: number;
  paused: boolean;
  playbackRate: number;
  readonly buffered: TimeRanges;
  readonly readyState: number;
}

/** Buffered ahead, in seconds, before a stream that ran dry goes on: more than one burst. */
const REFILL_S = 3;
/** A wait with less than this buffered ahead ran dry; one with more is the engine's own. */
const DRY_S = 0.5;
/** How long playback may make no progress before the player is reloaded. */
const STUCK_MS = 8000;
const TICK_MS = 250;
/** `HTMLMediaElement.HAVE_NOTHING`: no data at all yet. */
const HAVE_NOTHING = 0;

/** Seconds buffered ahead of where `m` plays. */
function bufferedAhead(m: LiveMedia): number {
  const { buffered: b, currentTime: t } = m;
  for (let i = 0; i < b.length; i++) {
    if (b.start(i) <= t + 0.1 && b.end(i) > t) return b.end(i) - t;
  }
  return 0;
}

export class LiveRefill {
  readonly #m: LiveMedia;
  readonly #onStuck: () => void;
  readonly #now: () => number;
  #holding = false;
  /** The speed to go on at once refilled: the viewer's, as it was when the stream ran dry. */
  #resume = 1;
  #lastTime = Number.NaN;
  #lastProgress = 0;

  constructor(media: LiveMedia, onStuck: () => void, now: () => number = Date.now) {
    this.#m = media;
    this.#onStuck = onStuck;
    this.#now = now;
  }

  /** Starts watching; returns the stop. */
  start(): () => void {
    this.#lastProgress = this.#now();
    const onWaiting = () => {
      if (bufferedAhead(this.#m) >= DRY_S) return;
      if (!this.#holding && this.#m.playbackRate > 0) this.#resume = this.#m.playbackRate;
      this.#holding = true;
      this.#rate(0);
    };
    this.#m.addEventListener("waiting", onWaiting);
    const tick = setInterval(() => {
      this.#tick();
    }, TICK_MS);
    return () => {
      clearInterval(tick);
      this.#m.removeEventListener("waiting", onWaiting);
      this.#release();
    };
  }

  #tick(): void {
    if (this.#holding && bufferedAhead(this.#m) >= REFILL_S) this.#release();
    const now = this.#now();
    // Paused by the viewer: a player that loaded nothing is paused as well, and counts as stuck.
    const paused = this.#m.paused && this.#m.readyState !== HAVE_NOTHING;
    if (paused || this.#m.currentTime !== this.#lastTime) {
      this.#lastTime = this.#m.currentTime;
      this.#lastProgress = now;
      return;
    }
    if (now - this.#lastProgress >= STUCK_MS) {
      this.#lastProgress = now;
      this.#release();
      this.#onStuck();
    }
  }

  #release(): void {
    if (!this.#holding) return;
    this.#holding = false;
    this.#rate(this.#resume);
  }

  #rate(rate: number): void {
    try {
      this.#m.playbackRate = rate;
    } catch {
      // A browser that refuses a rate of 0 just stalls as it would have.
    }
  }
}
