import { describe, expect, it } from "vitest";
import { compareSource, sameSource, storedFingerprint, type SourceFormat } from "./fingerprint.ts";

/** A copy's source fingerprint (docs/library.md "Versions"): when two are the same file. */

const f = (over: Partial<SourceFormat> = {}): SourceFormat => ({
  formatId: "137",
  size: null,
  lmt: null,
  etag: null,
  lastModified: null,
  ...over,
});

describe("sameSource", () => {
  it("is the same file when every format matches on what both know", () => {
    expect(
      sameSource(
        [f({ lmt: "1", size: 9 }), f({ formatId: "140", size: 3 })],
        [f({ lmt: "1", size: 9 }), f({ formatId: "140", size: 3 })],
      ),
    ).toBe(true);
    // One side knowing more doesn't make it differ.
    expect(sameSource([f({ etag: '"a"' })], [f({ etag: '"a"', size: 7 })])).toBe(true);
  });

  it("differs on another format, another file, or another count of formats", () => {
    expect(sameSource([f({ size: 9 })], [f({ formatId: "248", size: 9 })])).toBe(false);
    expect(sameSource([f({ lmt: "1" })], [f({ lmt: "2" })])).toBe(false);
    expect(sameSource([f({ size: 9, etag: '"a"' })], [f({ size: 9, etag: '"b"' })])).toBe(false);
    expect(sameSource([f({ size: 9 })], [f({ size: 9 }), f({ formatId: "140", size: 3 })])).toBe(
      false,
    );
  });

  it("can't call a format nothing is known of the same, nor compare without a fingerprint", () => {
    expect(sameSource([f()], [f()])).toBe(false);
    expect(sameSource(null, [f({ size: 1 })])).toBe(false);
    expect(sameSource([f({ size: 1 })], null)).toBe(false);
  });
});

describe("compareSource", () => {
  it("calls files different only on what is known", () => {
    expect(compareSource([f({ size: 9 })], [f({ size: 8 })])).toBe("different");
    expect(compareSource([f()], [f({ formatId: "248" })])).toBe("different");
    expect(compareSource([f()], [f(), f({ formatId: "140" })])).toBe("different");
    expect(compareSource([f({ size: 9 })], [f({ size: 9 })])).toBe("same");
    // Nothing known of a file, or no fingerprint: neither the same nor different.
    expect(
      compareSource(
        [f({ size: 9 }), f({ formatId: "140" })],
        [f({ size: 9 }), f({ formatId: "140" })],
      ),
    ).toBe("unknown");
    expect(compareSource(null, [f({ size: 9 })])).toBe("unknown");
  });
});

describe("storedFingerprint", () => {
  it("reads a stored fingerprint, and nothing from a copy that has none", () => {
    expect(storedFingerprint([f({ size: 1 })])).toEqual([f({ size: 1 })]);
    expect(storedFingerprint(null)).toBeNull();
    expect(storedFingerprint([])).toBeNull();
    expect(storedFingerprint([{ formatId: 7 }])).toBeNull();
  });
});
