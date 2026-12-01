import { describe, expect, it } from "vitest";

import { isWatchPage } from "./nav";

describe("isWatchPage", () => {
  it.each([
    ["/library/0190a3f2-7c1e-7000-8000-000000000200", true],
    ["/library/0190a3f2-7c1e-7000-8000-000000000200/", true],
    ["/library/audio", false],
    ["/library/channels", false],
    ["/library/playlists", false],
    ["/library/clips", false],
    ["/library/channels/Blender", false],
    ["/library/playlists/0190a3f2-7c1e-7000-8000-000000000300", false],
    ["/", false],
    ["/downloads", false],
    // A stream plays like a video; the saved channels' page and a channel's watch route don't.
    ["/stream/0190a3f2-7c1e-7000-8000-0000000000d1", true],
    ["/streams", false],
    ["/streams/0190a3f2-7c1e-7000-8000-0000000000e1/watch", false],
  ])("%s is %s", (pathname, expected) => {
    expect(isWatchPage(pathname)).toBe(expected);
  });
});
