import { describe, expect, it } from "vitest";
import { demoDay } from "./catalog.ts";

describe("the demo's now", () => {
  it("is 16:00 UTC on the day the seed runs, before or after that hour", () => {
    expect(demoDay(new Date("2026-11-30T03:12:00Z")).toISOString()).toBe(
      "2026-11-30T16:00:00.000Z",
    );
    expect(demoDay(new Date("2026-11-30T22:40:00Z")).toISOString()).toBe(
      "2026-11-30T16:00:00.000Z",
    );
  });
});
