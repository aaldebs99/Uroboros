import type { Chapter, ClipRange } from "@uroboros/contract";
import type { PlayerExtension } from "@videojs/react/video/extensions";

/**
 * A saved clip's window over the player's timeline (docs/sharing.md#clips): the store, and so the
 * skin's timeline, time and seeking, sees a video as long as the clip, starting at 0:00, while the
 * real media plays on its own timeline (watch progress, captions and the page's seeks stay in the
 * video's times). A player extension (patches/@videojs__react.patch exposes the registrar), so it
 * windows whatever media the player resolves, a direct file or a playback session.
 */

/** How near the clip's end counts as at it, in seconds (a frame or so). */
const AT_END = 0.05;

/** The members of the real media the window reads and drives. */
interface WindowMedia extends EventTarget {
  currentTime: number;
  readonly duration: number;
  readonly readyState: number;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly buffered: TimeRanges;
  readonly seekable: TimeRanges;
  play(): Promise<void>;
  pause(): void;
}

/** Time ranges, with `at` as well (the player reads the last range of `seekable` with it). */
type Ranges = TimeRanges & { at(i: number): [number, number] | undefined };

function toRanges(spans: [number, number][]): Ranges {
  return {
    length: spans.length,
    start: (i: number) => spans[i]?.[0] ?? 0,
    end: (i: number) => spans[i]?.[1] ?? 0,
    at: (i: number) => spans.at(i),
  };
}

const HAVE_METADATA = 1;

export class ClipWindowExtension implements PlayerExtension {
  readonly #range: ClipRange;
  #media: WindowMedia | null = null;
  #release: (() => void) | null = null;
  /** What the store sees in place of the media's own members; undefined leaves the media's. */
  readonly mediaOverride: object;

  constructor(range: ClipRange) {
    this.#range = range;
    // Read through the player's facade, which reads each member here first: an undefined one
    // leaves the media's own.
    this.mediaOverride = Object.defineProperties(
      {},
      {
        currentTime: {
          enumerable: true,
          get: () => this.#time(),
          set: (t: number | undefined) => {
            if (t !== undefined) this.#seek(t);
          },
        },
        duration: { enumerable: true, get: () => this.#duration() },
        buffered: { enumerable: true, get: () => this.#windowed((m) => m.buffered) },
        seekable: { enumerable: true, get: () => this.#windowed((m) => m.seekable) },
        ended: { enumerable: true, get: () => this.#ended() },
        play: { enumerable: true, value: () => this.#play() },
      },
    );
  }

  attach(target: { media: unknown }): void {
    this.detach();
    const m = target.media as WindowMedia;
    this.#media = m;
    // Seeks made on the element itself (shortcuts, chapters, the page) come back inside the clip,
    // and playback stops at its end.
    const hold = () => {
      this.#hold(m);
    };
    m.addEventListener("seeking", hold);
    m.addEventListener("timeupdate", hold);
    this.#release = () => {
      m.removeEventListener("seeking", hold);
      m.removeEventListener("timeupdate", hold);
    };
  }

  detach(): void {
    this.#release?.();
    this.#release = null;
    this.#media = null;
  }

  /** The clip's end, or the file's when the file ends first. */
  #end(m: WindowMedia): number {
    const { end } = this.#range;
    return Number.isFinite(m.duration) ? Math.min(end, m.duration) : end;
  }

  #ended(): boolean | undefined {
    const m = this.#media;
    return m === null ? undefined : m.ended || this.#atEnd(m);
  }

  #atEnd(m: WindowMedia): boolean {
    return m.currentTime >= this.#end(m) - AT_END;
  }

  #time(): number | undefined {
    const m = this.#media;
    if (m === null) return undefined;
    const { start } = this.#range;
    return Math.min(Math.max(m.currentTime - start, 0), Math.max(this.#end(m) - start, 0));
  }

  #seek(t: number): void {
    const m = this.#media;
    if (m === null) return;
    const { start } = this.#range;
    m.currentTime = Math.min(Math.max(start + t, start), this.#end(m));
  }

  #duration(): number | undefined {
    const m = this.#media;
    if (m === null) return undefined;
    if (m.readyState < HAVE_METADATA || !Number.isFinite(m.duration)) return Number.NaN;
    return Math.max(this.#end(m) - this.#range.start, 0);
  }

  /** The media's ranges inside the clip, on its timeline; what lies outside is dropped. */
  #windowed(of: (m: WindowMedia) => TimeRanges): Ranges | undefined {
    const m = this.#media;
    if (m === null) return undefined;
    const { start } = this.#range;
    const end = this.#end(m);
    const all = of(m);
    const spans: [number, number][] = [];
    for (let i = 0; i < all.length; i++) {
      const from = Math.max(all.start(i), start);
      const to = Math.min(all.end(i), end);
      if (to > from) spans.push([from - start, to - start]);
    }
    return toRanges(spans);
  }

  /** Play, from the clip's start again once at its end (as a video plays again once ended). */
  #play(): Promise<void> {
    const m = this.#media;
    if (m === null) return Promise.resolve();
    if (this.#atEnd(m)) m.currentTime = this.#range.start;
    return m.play();
  }

  /** Keeps the real playback inside the clip: before it comes to its start, past it to its end. */
  #hold(m: WindowMedia): void {
    const { start } = this.#range;
    const end = this.#end(m);
    const t = m.currentTime;
    if (t < start - AT_END) {
      m.currentTime = start;
    } else if (t > end + AT_END) {
      m.pause();
      m.currentTime = end;
    } else if (!m.paused && t >= end - AT_END) {
      m.pause();
      m.currentTime = end;
    }
  }
}

/** The chapters a clip overlaps, cut to it and moved onto its own timeline, for its window. */
export function windowChapters(chapters: readonly Chapter[], range: ClipRange): Chapter[] {
  return chapters.flatMap((c) => {
    const from = Math.max(c.start, range.start);
    const to = Math.min(c.end ?? range.end, range.end);
    return to > from ? [{ ...c, start: from - range.start, end: to - range.start }] : [];
  });
}
