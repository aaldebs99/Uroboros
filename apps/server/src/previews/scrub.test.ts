import { describe, expect, it } from "vitest";
import { scrubEvery, scrubSheetKey, scrubSheets, scrubVtt, stillSize } from "./scrub.ts";

describe("scrubEvery", () => {
  it("takes a still every second up to five minutes, then spaces them up to every 10 s", () => {
    expect([60, 300, 301, 600, 1800, 3000, 36_000].map(scrubEvery)).toEqual([
      1, 1, 2, 2, 6, 10, 10,
    ]);
  });

  it("takes one a second for a length it doesn't know", () => {
    expect([0, -5, Number.NaN, Number.POSITIVE_INFINITY].map(scrubEvery)).toEqual([1, 1, 1, 1]);
  });
});

describe("stillSize", () => {
  it("is 320 on the long side, whichever way the video stands", () => {
    expect(stillSize(854, 480)).toEqual({ width: 320, height: 180 });
    expect(stillSize(1080, 1920)).toEqual({ width: 180, height: 320 });
    expect(stillSize(640, 480)).toEqual({ width: 320, height: 240 });
  });

  it("keeps both sides even", () => {
    const { width, height } = stillSize(853, 471);
    expect(width % 2).toBe(0);
    expect(height % 2).toBe(0);
    expect(width).toBe(320);
  });

  it("never scales a small video up", () => {
    expect(stillSize(256, 144)).toEqual({ width: 256, height: 144 });
  });
});

describe("scrubSheets", () => {
  it("fits 25 stills to a grid", () => {
    expect([1, 25, 26, 360].map(scrubSheets)).toEqual([1, 1, 2, 15]);
  });
});

describe("scrubSheetKey", () => {
  it("stores the grids in the media's own folder beside its hover preview", () => {
    expect(scrubSheetKey("0190a3f2-7c1e-7000-8000-0000000000a1", 3)).toBe(
      ".previews/0190a3f2-7c1e-7000-8000-0000000000a1/scrub-3.jpg",
    );
  });
});

describe("scrubVtt", () => {
  const cues = (vtt: string) => vtt.trim().split("\n\n").slice(1);

  it("gives each still a cue across its interval, pointing at its place in its grid", () => {
    const vtt = scrubVtt({ every: 10, frames: 27, width: 320, height: 180 });
    expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
    const all = cues(vtt);
    expect(all).toHaveLength(27);
    expect(all[0]).toBe("00:00:00.000 --> 00:00:10.000\nscrub/0#xywh=0,0,320,180");
    expect(all[7]).toBe("00:01:10.000 --> 00:01:20.000\nscrub/0#xywh=640,180,320,180");
    expect(all[24]).toBe("00:04:00.000 --> 00:04:10.000\nscrub/0#xywh=1280,720,320,180");
    expect(all[26]).toBe("00:04:20.000 --> 00:04:30.000\nscrub/1#xywh=320,0,320,180");
  });

  it("writes hours past the first", () => {
    const all = cues(scrubVtt({ every: 10, frames: 400, width: 180, height: 320 }));
    expect(all[399]).toBe("01:06:30.000 --> 01:06:40.000\nscrub/15#xywh=720,1280,180,320");
  });
});
