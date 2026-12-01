import { describe, expect, it } from "vitest";
import { atom, atomEntry, CHANNEL } from "../../../test/atom.ts";
import { parseAtom } from "./atom.ts";

/** YouTube's Atom, as its feed and Google's WebSub hub send it (docs/automation.md). */

describe("parseAtom", () => {
  it("reads each video, its channel and when it came out, in the feed's order", () => {
    const feed = parseAtom(
      atom(
        atomEntry("x-IFZHHKrW8", "2026-11-24T17:49:58+00:00"),
        atomEntry("aqz-KE-bpKQ", "2026-11-20T09:00:00+00:00"),
      ),
    );
    expect(feed.entries).toEqual([
      {
        videoId: "x-IFZHHKrW8",
        channelId: CHANNEL,
        published: new Date("2026-11-24T17:49:58Z"),
      },
      {
        videoId: "aqz-KE-bpKQ",
        channelId: CHANNEL,
        published: new Date("2026-11-20T09:00:00Z"),
      },
    ]);
    // The feed's own <published> (the channel's start) is no video's.
    expect(feed.deleted).toEqual([]);
  });

  it("skips an entry without a video id of YouTube's shape, and reads a bad date as none", () => {
    const feed = parseAtom(
      atom(
        atomEntry("../../etc", "2026-11-24T17:49:58+00:00"),
        atomEntry("x-IFZHHKrW8", "yesterday", "not-a-channel"),
      ),
    );
    expect(feed.entries).toEqual([{ videoId: "x-IFZHHKrW8", channelId: null, published: null }]);
  });

  it("reads a pushed deletion", () => {
    const pushed = `<feed xmlns:at="http://purl.org/atompub/tombstones/1.0" xmlns="http://www.w3.org/2005/Atom">
  <at:deleted-entry ref="yt:video:x-IFZHHKrW8" when="2026-11-25T10:00:00+00:00">
   <link href="https://www.youtube.com/watch?v=x-IFZHHKrW8"/>
  </at:deleted-entry>
</feed>`;
    expect(parseAtom(pushed)).toEqual({ entries: [], deleted: ["x-IFZHHKrW8"] });
  });

  it("reads nothing from something else", () => {
    expect(parseAtom("<html>a challenge</html>")).toEqual({ entries: [], deleted: [] });
  });
});
