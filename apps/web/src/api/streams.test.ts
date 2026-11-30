import { describe, expect, it } from "vitest";

import { pollIntervalOf } from "./streams";

/** How often a stream's page asks about it (docs/streams.md "Watching and stopping"). */

describe("pollIntervalOf", () => {
  it("asks four times a second while a stream gets ready, so it plays the moment it can", () => {
    for (const state of ["probing", "upcoming", "queued", "starting"] as const) {
      expect(pollIntervalOf(state, false)).toBe(250);
    }
    // A jump's period: as often, until it plays.
    expect(pollIntervalOf("running", true)).toBe(250);
  });

  it("only keeps a playing stream watched, every 20 s, and stops asking about one that is over", () => {
    expect(pollIntervalOf("running", false)).toBe(20_000);
    expect(pollIntervalOf("ended", false)).toBe(20_000);
    expect(pollIntervalOf("failed", false)).toBe(false);
    expect(pollIntervalOf("stopped", false)).toBe(false);
    expect(pollIntervalOf(undefined, false)).toBe(false);
  });
});
