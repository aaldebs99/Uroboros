import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIVE_CHECK_MINUTES,
  LIVE_CHECK_CHOICES,
  NewStreamChannel,
  StreamChannelEdit,
  StreamCheck,
} from "./streamChannels.ts";

/** Stream channels (docs/streams.md#channels): checked links and saved channels. */

const CHECK = "0b5a7c1e-6f43-4f6e-9d1c-0a8b3a2c6e11";

describe("NewStreamChannel", () => {
  it("checks a new channel every 5 minutes and notifies, unless said", () => {
    expect(NewStreamChannel.parse({ checkId: CHECK, name: "  Somebody  " })).toEqual({
      checkId: CHECK,
      name: "Somebody",
      checkMinutes: DEFAULT_LIVE_CHECK_MINUTES,
      notify: true,
    });
    expect(LIVE_CHECK_CHOICES).toContain(DEFAULT_LIVE_CHECK_MINUTES);
  });

  it("takes never (null) and a minute to a day, nothing faster or slower", () => {
    const at = (checkMinutes: number | null) =>
      NewStreamChannel.safeParse({ checkId: CHECK, name: "x", checkMinutes }).success;
    expect([at(null), at(1), at(1440)]).toEqual([true, true, true]);
    expect([at(0), at(1441), at(2.5)]).toEqual([false, false, false]);
  });

  it("wants a name", () => {
    expect(NewStreamChannel.safeParse({ checkId: CHECK, name: "   " }).success).toBe(false);
  });
});

describe("StreamChannelEdit", () => {
  it("changes only the fields given", () => {
    expect(StreamChannelEdit.parse({ notify: false })).toEqual({ notify: false });
    expect(StreamChannelEdit.parse({ checkMinutes: null })).toEqual({ checkMinutes: null });
  });

  it("has no quality: a channel's stream starts at the best available, switched in the player", () => {
    expect(StreamChannelEdit.parse({ name: "Somebody", quality: "720" })).toEqual({
      name: "Somebody",
    });
  });
});

describe("StreamCheck", () => {
  it("is null-outcome while it is being checked", () => {
    const checking = {
      id: CHECK,
      url: "https://www.twitch.tv/somebody",
      outcome: null,
      title: null,
      thumbnailUrl: null,
      releaseAt: null,
      channel: null,
      error: null,
    };
    expect(StreamCheck.parse(checking)).toEqual(checking);
  });
});
