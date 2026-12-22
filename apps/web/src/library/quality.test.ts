import { describe, expect, it } from "vitest";

import { qualityChoices } from "./quality";

const labels = (width: number | null, height: number | null, qualities: string[] = []) =>
  qualityChoices({
    width,
    height,
    qualities: qualities as Parameters<typeof qualityChoices>[0]["qualities"],
  }).map((c) => c.label);

describe("qualityChoices", () => {
  it("names the original by its short side, as the rungs are", () => {
    expect(labels(1920, 1080, ["1080", "720"])).toEqual(["Original (1080p)", "1080p", "720p"]);
    expect(labels(2560, 1440)[0]).toBe("Original (1440p)");
    expect(labels(1920, 800)[0]).toBe("Original (800p)");
  });

  it("names a vertical original by its short side too", () => {
    expect(labels(1080, 1920)[0]).toBe("Original (1080p)");
  });

  it("calls a 2160 short side 4K and 4320 8K, and leaves the rungs as they are", () => {
    expect(labels(3840, 2160, ["2160", "1440"])).toEqual(["Original (4K)", "2160p", "1440p"]);
    expect(labels(7680, 4320)[0]).toBe("Original (8K)");
  });

  it("says just Original without a size", () => {
    expect(labels(null, null, ["720"])).toEqual(["Original", "720p"]);
    expect(labels(1920, null)[0]).toBe("Original");
  });

  it("keeps the values the player switches on", () => {
    expect(
      qualityChoices({ width: 1920, height: 1080, qualities: ["1080", "720"] }).map((c) => c.value),
    ).toEqual(["original", "1080", "720"]);
  });
});
