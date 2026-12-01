import { describe, expect, it } from "vitest";

import { pollIntervalOf } from "./streams";

/** How often a stream's page asks about it (docs/streams.md "Watching and stopping"). */

describe("pollIntervalOf", () => {
  it("asks four times a second while a stream gets ready, so it plays the moment it can", () => {
    for (const state of ["probing", "upcoming", "queued", "starting"] as const) {
      expect(pollIntervalOf({ state, mode: null }, false)).toBe(250);
    }
    // A jump's period: as often, until it plays.
    expect(pollIntervalOf({ state: "running", mode: "on_demand" }, true)).toBe(250);
  });

  it("asks four times a second while a live switch waits, whoever asked for it", () => {
    // The page reloaded while it waits: it moves to the new pull the moment that has a part.
    expect(pollIntervalOf({ state: "running", mode: "live", switching: "480" }, false)).toBe(250);
    expect(pollIntervalOf({ state: "running", mode: "live", switching: null }, false)).toBe(20_000);
  });

  it("follows a video on demand's pull every 2 s, so a spot pulled since seeks rather than jumps", () => {
    // A pull runs far ahead of playback: 20 s behind, the page took pulled spots for elsewhere.
    expect(pollIntervalOf({ state: "running", mode: "on_demand" }, false)).toBe(2000);
  });

  it("only keeps a playing stream watched, every 20 s, and stops asking about one that is over", () => {
    expect(pollIntervalOf({ state: "running", mode: "live" }, false)).toBe(20_000);
    expect(pollIntervalOf({ state: "ended", mode: "on_demand" }, false)).toBe(20_000);
    expect(pollIntervalOf({ state: "failed", mode: null }, false)).toBe(false);
    expect(pollIntervalOf({ state: "stopped", mode: "live" }, false)).toBe(false);
    expect(pollIntervalOf(undefined, false)).toBe(false);
  });
});
