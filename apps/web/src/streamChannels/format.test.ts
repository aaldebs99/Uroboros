import { describe, expect, it } from "vitest";

import { streamChannel } from "../test/streams";
import { checksLine, liveBadge, liveLine } from "./format";

/** A saved stream channel's row (docs/streams.md#channels). */

const NOW = Date.parse("2026-11-30T18:02:00.000Z");

describe("liveBadge", () => {
  it("says live, scheduled or offline, and nothing before the first check", () => {
    const live = streamChannel().live;
    expect(liveBadge({ ...live, state: "live" })).toEqual({ tone: "success", label: "LIVE" });
    expect(liveBadge({ ...live, state: "upcoming" })).toEqual({
      tone: "warning",
      label: "Scheduled",
    });
    expect(liveBadge({ ...live, state: "offline" })).toEqual({ tone: "muted", label: "Offline" });
    expect(liveBadge({ ...live, state: "unknown" })).toBeNull();
  });
});

describe("checksLine", () => {
  it("says the site, how often it is checked, and when it last was", () => {
    expect(checksLine(streamChannel(), NOW)).toBe(
      "Twitch · every 5 minutes · checked 2 minutes ago",
    );
  });

  it("says a channel checked only when asked, and one not checked yet", () => {
    const never = streamChannel({
      site: "example.com",
      checkMinutes: null,
      live: { ...streamChannel().live, checkedAt: null },
    });
    expect(checksLine(never, NOW)).toBe("example.com · never checked by itself · not checked yet");
  });
});

describe("liveLine", () => {
  it("says the site and since when it has been live, as far as the checks saw", () => {
    const live = { ...streamChannel().live, state: "live" as const };
    const since = streamChannel({ live: { ...live, since: "2026-11-30T17:02:00.000Z" } });
    expect(liveLine(since, NOW)).toBe("Twitch · started 1 hour ago");
    expect(liveLine(streamChannel({ site: "kick", live }), NOW)).toBe("Kick · live");
  });
});
