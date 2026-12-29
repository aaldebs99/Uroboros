import { describe, expect, it } from "vitest";

import { goesOn, type ItemSource, searchOf } from "./source";

const video = (over: Partial<ItemSource> = {}): ItemSource => ({
  kind: "item",
  entryId: "a",
  startAt: null,
  queue: null,
  savedClipId: null,
  ...over,
});

describe("goesOn", () => {
  it("goes on with the same video, however it was started or in whatever playlist", () => {
    expect(goesOn(video(), video())).toBe(true);
    expect(goesOn(video({ startAt: 90 }), video())).toBe(true);
    expect(goesOn(video(), video({ queue: { kind: "playlist", id: "p" } }))).toBe(true);
  });

  it("starts over for another video, a moment asked for, or a saved clip", () => {
    expect(goesOn(video(), video({ entryId: "b" }))).toBe(false);
    expect(goesOn(video(), video({ startAt: 90 }))).toBe(false);
    expect(goesOn(video(), video({ savedClipId: "c" }))).toBe(false);
  });

  it("goes on with the same stream only", () => {
    expect(goesOn({ kind: "stream", viewId: "v" }, { kind: "stream", viewId: "v" })).toBe(true);
    expect(goesOn({ kind: "stream", viewId: "v" }, { kind: "stream", viewId: "w" })).toBe(false);
    expect(goesOn({ kind: "stream", viewId: "a" }, video())).toBe(false);
  });
});

describe("searchOf", () => {
  it("opens the page in its playlist, or at its saved clip, never at a moment", () => {
    expect(searchOf(video({ startAt: 90 }))).toEqual({});
    expect(searchOf(video({ queue: { kind: "playlist", id: "p" } }))).toEqual({ list: "p" });
    expect(searchOf(video({ savedClipId: "c" }))).toEqual({ clip: "c" });
  });
});
