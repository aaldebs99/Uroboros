import { DEFAULT_SPONSORBLOCK_COLORS } from "@uroboros/contract";
import { describe, expect, it } from "vitest";

import { labelColor, readableOn } from "./sponsorLabelColors";

describe("a SponsorBlock label badge's colors", () => {
  it("writes black or white on its color, whichever reads better", () => {
    expect(readableOn("#ffff00")).toBe("#000000");
    expect(readableOn("#00d400")).toBe("#000000");
    // Exclusive Access's teal is just light enough that black reads better.
    expect(readableOn("#008a5c")).toBe("#000000");
    expect(readableOn("#0202ed")).toBe("#ffffff");
    expect(readableOn("#395699")).toBe("#ffffff");
  });

  it("fills each label with the person's color for it", () => {
    const colors = { ...DEFAULT_SPONSORBLOCK_COLORS, selfpromo: "#123456" };
    expect(labelColor("sponsor", colors)).toBe("#00d400");
    expect(labelColor("selfpromo", colors)).toBe("#123456");
    expect(labelColor("exclusive_access", colors)).toBe("#008a5c");
  });
});
