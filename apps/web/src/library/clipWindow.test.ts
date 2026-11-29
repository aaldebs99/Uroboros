import { describe, expect, it } from "vitest";

import { ClipWindowExtension, windowChapters } from "./clipWindow";

/** Time ranges as the media gives them. */
const ranges = (spans: [number, number][]): TimeRanges => ({
  length: spans.length,
  start: (i: number) => spans[i]?.[0] ?? 0,
  end: (i: number) => spans[i]?.[1] ?? 0,
});

/** What the window reads and drives of the real media: the element's own members. */
class FakeMedia extends EventTarget {
  currentTime = 0;
  duration = 600;
  readyState = 4;
  paused = true;
  ended = false;
  buffered = ranges([]);
  seekable = ranges([[0, 600]]);
  play(): Promise<void> {
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
}

/** The members the store sees through the window, as the player's facade reads them. */
interface Seen {
  currentTime: number;
  readonly duration: number;
  readonly ended: boolean | undefined;
  readonly buffered: (TimeRanges & { at(i: number): [number, number] | undefined }) | undefined;
  readonly seekable: (TimeRanges & { at(i: number): [number, number] | undefined }) | undefined;
  play(): Promise<void>;
}

/** A window over 62–90 s, attached to a fake media. */
function attached(over: Partial<FakeMedia> = {}) {
  const media = Object.assign(new FakeMedia(), over);
  const ext = new ClipWindowExtension({ start: 62, end: 90 });
  ext.attach({ media });
  return { media, ext, seen: ext.mediaOverride as unknown as Seen };
}

const spans = (r: TimeRanges | undefined) =>
  r === undefined ? null : Array.from({ length: r.length }, (_, i) => [r.start(i), r.end(i)]);

describe("a saved clip's window over the player's timeline", () => {
  it("shows the store the clip's own timeline: its time from the clip's start, its length as the duration", () => {
    const { media, seen } = attached({ currentTime: 72 });
    expect(seen.currentTime).toBe(10);
    expect(seen.duration).toBe(28);
    media.currentTime = 30;
    expect(seen.currentTime).toBe(0);
    // A clip running past a shorter file ends with it.
    expect(attached({ duration: 80 }).seen.duration).toBe(18);
    // Before the metadata, no length yet.
    expect(attached({ readyState: 0, duration: Number.NaN }).seen.duration).toBeNaN();
  });

  it("seeks within the clip, never past its bounds", () => {
    const { media, seen } = attached();
    seen.currentTime = 5;
    expect(media.currentTime).toBe(67);
    seen.currentTime = -3;
    expect(media.currentTime).toBe(62);
    seen.currentTime = 100;
    expect(media.currentTime).toBe(90);
  });

  it("moves what is buffered and seekable into the clip, dropping what lies outside it", () => {
    const { seen } = attached({
      buffered: ranges([
        [0, 70],
        [80, 200],
      ]),
    });
    expect(spans(seen.buffered)).toEqual([
      [0, 8],
      [18, 28],
    ]);
    expect(seen.buffered?.at(-1)).toEqual([18, 28]);
    expect(spans(seen.seekable)).toEqual([[0, 28]]);
    expect(spans(attached({ buffered: ranges([[100, 200]]) }).seen.buffered)).toEqual([]);
  });

  it("is ended at the clip's end, and plays it again from its start", async () => {
    const { media, seen } = attached({ currentTime: 90 });
    expect(seen.ended).toBe(true);
    await seen.play();
    expect(media.currentTime).toBe(62);
    expect(media.paused).toBe(false);
    expect(seen.ended).toBe(false);
  });

  it("holds the real playback inside the clip: it pauses at the end, and a seek outside comes back", () => {
    const { media } = attached({ currentTime: 89.9, paused: false });
    media.currentTime = 90.2;
    media.dispatchEvent(new Event("timeupdate"));
    expect(media.paused).toBe(true);
    expect(media.currentTime).toBe(90);
    // A seek made on the element itself (a shortcut, a chapter), before the clip or after it.
    media.currentTime = 30;
    media.dispatchEvent(new Event("seeking"));
    expect(media.currentTime).toBe(62);
    media.currentTime = 400;
    media.dispatchEvent(new Event("seeking"));
    expect(media.currentTime).toBe(90);
  });

  it("lets go of the media once detached", () => {
    const { media, ext, seen } = attached({ currentTime: 72 });
    ext.detach();
    // Nothing overridden: the player reads the media's own members again.
    expect(seen.ended).toBeUndefined();
    expect(seen.buffered).toBeUndefined();
    media.currentTime = 30;
    media.dispatchEvent(new Event("seeking"));
    expect(media.currentTime).toBe(30);
  });
});

describe("the chapters a saved clip shows", () => {
  it("are those it overlaps, cut to it, on its own timeline", () => {
    const chapters = [
      { start: 0, end: 60, title: "Intro" },
      { start: 60, end: 75, title: "Beach" },
      { start: 75, end: null, title: "Sunset" },
    ];
    expect(windowChapters(chapters, { start: 62, end: 90 })).toEqual([
      { start: 0, end: 13, title: "Beach" },
      { start: 13, end: 28, title: "Sunset" },
    ]);
    expect(windowChapters(chapters, { start: 10, end: 20 })).toEqual([
      { start: 0, end: 10, title: "Intro" },
    ]);
  });
});
