import { parseMediaPlaylist, RelayWindow, type Segment } from "./playlist.ts";
import { findCleanSession, type Found, type Session, type SessionDeps } from "./session.ts";

/**
 * The Twitch relay (docs/streams.md "Twitch ads"): what ffmpeg reads in place of Twitch's media
 * playlist on an ad-free pull. It polls the session's playlist directly and lists its broadcast
 * segments under a media sequence of its own; when an ad starts it finds a fresh clean session and
 * carries on from its segment after the last broadcast one, a discontinuity between. When no clean
 * session turns up it lists the ad, as Twitch sends it, and tries again now and then.
 */

export interface RelayLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface RelayOptions {
  proxies: readonly string[];
  deps: SessionDeps;
  signal: AbortSignal;
  log: RelayLog;
  /** How often it reads the session's playlist (1 s). */
  pollMs?: number;
  /** Proxy tries per search for a clean session, before the one direct try (3). */
  swapTries?: number;
  /** While an ad plays for want of a clean session, how long between searches (10 s). */
  retryMs?: number;
  /** How many segments its playlist lists (20). */
  windowSize?: number;
}

/** Polls failing in a row before the session is given up for a fresh one. */
const FAILURES_BEFORE_SWAP = 5;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/** The segments before the first ad. */
function beforeAd(segments: readonly Segment[]): Segment[] {
  const ad = segments.findIndex((s) => s.ad);
  return ad === -1 ? [...segments] : segments.slice(0, ad);
}

export class TwitchRelay {
  private readonly window: RelayWindow;
  private readonly stopper = new AbortController();
  private readonly signal: AbortSignal;
  private current: Session;
  /** Listing the session's ads, for want of a clean session; searching again from `nextSearch`. */
  private showingAds: boolean;
  private nextSearch = 0;
  /** A session just swapped in: the next segments listed start with a discontinuity. */
  private marked = false;
  private lastMsn = -1;
  private failures = 0;
  /** The poll loop, over once the broadcast ends or the relay stops. */
  readonly done: Promise<void>;

  private constructor(
    private readonly o: RelayOptions,
    first: Session,
    withAds: boolean,
  ) {
    this.window = new RelayWindow(o.windowSize ?? 20);
    this.signal = AbortSignal.any([o.signal, this.stopper.signal]);
    this.current = first;
    this.showingAds = withAds;
    this.nextSearch = Date.now() + this.retryMs();
    this.list(withAds ? first.playlist.segments : beforeAd(first.playlist.segments));
    this.done = this.loop();
  }

  /**
   * Finds the first session, a clean one unless none turns up (then one with the ad, listed), and
   * starts polling it. Fails when no session can be had at all.
   */
  static async start(o: RelayOptions): Promise<TwitchRelay> {
    const found = await TwitchRelay.search(o);
    const first = found.clean ?? found.last;
    if (first === null) throw new Error(`no Twitch session: ${found.attempts.join("; ")}`);
    if (found.clean === null) {
      o.log.warn({ attempts: found.attempts }, "no clean Twitch session; the ad plays");
    } else {
      o.log.info({ attempts: found.attempts }, "a clean Twitch session");
    }
    return new TwitchRelay(o, first, found.clean === null);
  }

  private static search(o: RelayOptions): Promise<Found> {
    return findCleanSession(o.proxies, o.deps, { tries: o.swapTries ?? 3, signal: o.signal });
  }

  /** The first session's yt-dlp answer: what the pull's info is made from. */
  answer(): Record<string, unknown> {
    return this.current.extracted.answer;
  }

  /** The playlist ffmpeg reads, as it is now. */
  render(): string {
    return this.window.render();
  }

  stop(): void {
    this.stopper.abort();
  }

  private retryMs(): number {
    return this.o.retryMs ?? 10_000;
  }

  /** The segments newer than the last listed: by clock time, else by sequence in one session. */
  private newer(segments: readonly Segment[]): Segment[] {
    const lastAt = this.window.lastAt();
    return segments.filter((s) =>
      lastAt !== null && s.at !== null ? s.at > lastAt : s.msn > this.lastMsn,
    );
  }

  private list(segments: readonly Segment[]): void {
    const fresh = this.newer(segments);
    if (fresh.length === 0) return;
    this.window.append(fresh, this.marked);
    this.marked = false;
    this.lastMsn = Math.max(this.lastMsn, ...fresh.map((s) => s.msn));
  }

  private async loop(): Promise<void> {
    const stopped = () => this.signal.aborted;
    while (!stopped()) {
      await sleep(this.o.pollMs ?? 1000, this.signal);
      // Stopped while it slept: no more polls.
      if (stopped() || (await this.poll())) return;
    }
  }

  /** One read of the session's playlist; true once the broadcast is over. */
  private async poll(): Promise<boolean> {
    let res;
    try {
      res = await this.o.deps.direct(this.current.extracted.url, this.signal);
    } catch {
      return this.failed();
    }
    if (res.status !== 200) return this.failed();
    this.failures = 0;
    const playlist = parseMediaPlaylist(res.body, this.current.extracted.url);
    if (playlist.ended) {
      this.list(this.showingAds ? playlist.segments : beforeAd(playlist.segments));
      this.window.end();
      return true;
    }
    await this.take(this.newer(playlist.segments));
    return false;
  }

  /** What a poll found new: listed up to an ad, which sends it searching for a clean session. */
  private async take(fresh: Segment[]): Promise<void> {
    if (this.showingAds) {
      this.list(fresh);
      if (fresh.length > 0 && !fresh.some((s) => s.ad)) this.showingAds = false;
      else if (Date.now() >= this.nextSearch) await this.swap();
      return;
    }
    const live = beforeAd(fresh);
    this.list(live);
    if (live.length < fresh.length) await this.swap();
  }

  /** A poll that failed; after a few in a row, a fresh session, or the end when none can be had. */
  private async failed(): Promise<boolean> {
    if (this.signal.aborted) return true;
    if (++this.failures < FAILURES_BEFORE_SWAP) return false;
    this.failures = 0;
    if (await this.swap(true)) return false;
    this.window.end();
    return true;
  }

  /**
   * A fresh clean session in place of the current one, carrying on after the last segment listed;
   * none clean: the ad is listed, the current session's or, when it stopped answering (`dead`), the
   * last one found's, and searching starts again later. False when no session could be had at all.
   */
  private async swap(dead = false): Promise<boolean> {
    const started = Date.now();
    let found: Found;
    try {
      found = await TwitchRelay.search(this.o);
    } catch {
      return true;
    }
    const secs = (Date.now() - started) / 1000;
    if (found.clean === null) {
      this.showingAds = true;
      this.nextSearch = Date.now() + this.retryMs();
      this.o.log.warn({ secs, attempts: found.attempts }, "no clean Twitch session; the ad plays");
      if (dead && found.last !== null) this.adopt(found.last, found.last.playlist.segments);
      return found.last !== null;
    }
    this.showingAds = false;
    this.adopt(found.clean, beforeAd(found.clean.playlist.segments));
    this.o.log.info({ secs, attempts: found.attempts }, "swapped Twitch sessions past an ad");
    return true;
  }

  /** `session` in place of the current one, its `segments` listed after a discontinuity. */
  private adopt(session: Session, segments: readonly Segment[]): void {
    this.current = session;
    this.marked = true;
    this.lastMsn = -1;
    this.list(segments);
  }
}
