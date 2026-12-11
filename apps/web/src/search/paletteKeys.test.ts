import type { LibraryPageEntry, PreviewEntry } from "@uroboros/contract";
import { describe, expect, it } from "vitest";

import { paletteKeyAction } from "./paletteKeys";
import type { PaletteOption } from "./paletteOptions";

const press = (key: string, init: KeyboardEventInit = { ctrlKey: true }) =>
  new KeyboardEvent("keydown", { key, ...init });

const spring: PreviewEntry = {
  id: "WhWc3b3KhnY",
  extractor: "Youtube",
  url: "https://www.youtube.com/watch?v=WhWc3b3KhnY",
  title: "Spring",
  duration: 465,
  uploader: "Blender Studio",
  thumbnailUrl: null,
};
const result: PaletteOption = { kind: "result", key: "result-WhWc3b3KhnY", result: spring };

const LINK = "https://youtu.be/aqz-KE-bpKQ";
const linkOptions: PaletteOption[] = [
  { kind: "download", key: "download", url: LINK },
  { kind: "format", key: "format", url: LINK },
  { kind: "stream", key: "stream", url: LINK },
];

const entry: PaletteOption = {
  kind: "entry",
  key: "entry-1",
  entry: { id: "1", title: "Big Buck Bunny" } as LibraryPageEntry,
};
const searchYouTube: PaletteOption = { kind: "youtube", key: "youtube", query: "spring" };

describe("paletteKeyAction", () => {
  it("streams, downloads or opens the highlighted YouTube result", () => {
    const options = [result];
    expect(paletteKeyAction(press("s"), result, options)).toEqual({
      kind: "stream",
      url: spring.url,
    });
    expect(paletteKeyAction(press("d"), result, options)).toEqual({
      kind: "download",
      option: result,
    });
    expect(paletteKeyAction(press("o"), result, options)).toEqual({
      kind: "open",
      url: spring.url,
    });
  });

  it("takes ⌘ as well as Ctrl, and neither Shift, Alt nor another letter", () => {
    expect(paletteKeyAction(press("S", { metaKey: true }), result, [result])?.kind).toBe("stream");
    expect(paletteKeyAction(press("s", { ctrlKey: true, shiftKey: true }), result, [result])).toBe(
      null,
    );
    expect(paletteKeyAction(press("d", { ctrlKey: true, altKey: true }), result, [result])).toBe(
      null,
    );
    expect(paletteKeyAction(press("s", {}), result, [result])).toBe(null);
    expect(paletteKeyAction(press("k"), result, [result])).toBe(null);
  });

  it.each(linkOptions)("streams or downloads a pasted link from any of its rows ($kind)", (at) => {
    expect(paletteKeyAction(press("s"), at, linkOptions)).toEqual({ kind: "stream", url: LINK });
    expect(paletteKeyAction(press("d"), at, linkOptions)).toEqual({
      kind: "download",
      option: linkOptions[0],
    });
    // Opening is a result's alone: the link is what was just pasted.
    expect(paletteKeyAction(press("o"), at, linkOptions)).toBe(null);
  });

  it("leaves the keys to the browser everywhere else", () => {
    for (const s of ["s", "d", "o"]) {
      expect(paletteKeyAction(press(s), entry, [entry, searchYouTube])).toBe(null);
      expect(paletteKeyAction(press(s), searchYouTube, [entry, searchYouTube])).toBe(null);
      // A link the library has already: its entries, no Download or Stream.
      expect(paletteKeyAction(press(s), entry, [entry])).toBe(null);
      expect(paletteKeyAction(press(s), undefined, [])).toBe(null);
    }
  });
});
