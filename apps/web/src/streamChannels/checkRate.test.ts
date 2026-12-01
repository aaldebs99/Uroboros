import { describe, expect, it } from "vitest";

import { rateChoices, rateLabel, rateOf, rateValue } from "./checkRate";

/** How often a saved stream channel is checked (docs/streams.md#channels). */

describe("rateLabel", () => {
  it("says each rate plainly", () => {
    expect([1, 5, 60, 120, null].map(rateLabel)).toEqual([
      "Every minute",
      "Every 5 minutes",
      "Every hour",
      "Every 2 hours",
      "When I look",
    ]);
  });
});

describe("rateChoices", () => {
  it("offers the minute to the hour, fastest first, then never", () => {
    expect(rateChoices()).toEqual([1, 2, 5, 10, 15, 30, 60, null]);
  });

  it("keeps a channel's own rate among them when it isn't one", () => {
    expect(rateChoices(90)).toEqual([1, 2, 5, 10, 15, 30, 60, 90, null]);
  });
});

describe("rateValue and rateOf", () => {
  it("say never as off, and back", () => {
    expect(rateValue(null)).toBe("off");
    expect(rateOf("off")).toBeNull();
    expect(rateOf(rateValue(15))).toBe(15);
  });
});
