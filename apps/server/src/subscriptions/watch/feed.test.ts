import { describe, expect, it } from "vitest";
import { atom, atomEntry } from "../../../test/atom.ts";
import { type FetchFeed, FeedUnavailable, feedUrlOf, fetchFeed } from "./feed.ts";

/** Which of YouTube's feeds a subscription looks at, and how (docs/automation.md). */

const CHANNEL = "UCSMOQeBJ2RAnuFungnQOxLg";
const FEED = "https://www.youtube.com/feeds/videos.xml";
const tab = (name: string, url: string) => ({ name, url });

describe("feedUrlOf", () => {
  const channel = { kind: "channel" as const, source_id: CHANNEL };
  it("reads each channel tab from its uploads playlist", () => {
    expect(
      feedUrlOf(channel, tab("Videos", "https://www.youtube.com/@BlenderOfficial/videos")),
    ).toBe(`${FEED}?playlist_id=UULFSMOQeBJ2RAnuFungnQOxLg`);
    expect(
      feedUrlOf(channel, tab("Shorts", `https://www.youtube.com/channel/${CHANNEL}/shorts`)),
    ).toBe(`${FEED}?playlist_id=UUSHSMOQeBJ2RAnuFungnQOxLg`);
    expect(
      feedUrlOf(channel, tab("Live", "https://www.youtube.com/@BlenderOfficial/streams")),
    ).toBe(`${FEED}?playlist_id=UULVSMOQeBJ2RAnuFungnQOxLg`);
  });

  it("has none for a tab without an uploads playlist, an id not of YouTube's shape, or an ordinary playlist", () => {
    const podcasts = tab("Podcasts", "https://www.youtube.com/@BlenderOfficial/podcasts");
    expect(feedUrlOf(channel, podcasts)).toBeNull();
    const videos = tab("Videos", "https://www.youtube.com/@b/videos");
    expect(feedUrlOf({ kind: "channel", source_id: "@b" }, videos)).toBeNull();
    expect(feedUrlOf({ kind: "channel", source_id: "UC1&x=y" }, videos)).toBeNull();
    // A playlist's feed is its first 15 in its own order: a video added at the end never shows.
    const list = tab("Open movies", "https://www.youtube.com/playlist?list=PLa1F2ddGya_8NhFM");
    expect(
      feedUrlOf({ kind: "playlist", source_id: "PLa1F2ddGya_8NhFM-rx_xh5Sl" }, list),
    ).toBeNull();
  });

  it("reads an uploads playlist's own feed, newest first", () => {
    const uploads = tab("Uploads", "https://www.youtube.com/playlist?list=UUSMOQ");
    expect(feedUrlOf({ kind: "playlist", source_id: "UUSMOQeBJ2RAnuFungnQOxLg" }, uploads)).toBe(
      `${FEED}?playlist_id=UUSMOQeBJ2RAnuFungnQOxLg`,
    );
  });
});

/** A fetch answering `res`, noting what it was asked. */
function answering(res: () => Response) {
  const asked: { url: string; init: RequestInit }[] = [];
  const fetchImpl: FetchFeed = (url, init) => {
    asked.push({ url, init });
    return Promise.resolve(res());
  };
  return { asked, fetchImpl };
}

const URL_ = `${FEED}?playlist_id=UULFSMOQeBJ2RAnuFungnQOxLg`;

describe("fetchFeed", () => {
  it("asks YouTube's feed over https, following no redirect, and reads its videos", async () => {
    const f = answering(() => new Response(atom(atomEntry("x-IFZHHKrW8", "2026-11-24T17:49:58Z"))));
    const entries = await fetchFeed(URL_, f.fetchImpl);
    expect(entries.map((e) => e.videoId)).toEqual(["x-IFZHHKrW8"]);
    expect(f.asked[0]?.init.redirect).toBe("error");
    expect(f.asked[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("asks nothing of http or another host", async () => {
    const f = answering(() => new Response(atom()));
    await expect(fetchFeed(URL_.replace("https:", "http:"), f.fetchImpl)).rejects.toThrow();
    await expect(fetchFeed("https://example.com/feeds/videos.xml", f.fetchImpl)).rejects.toThrow();
    expect(f.asked).toEqual([]);
  });

  it("reads a feed that doesn't exist as empty, and any other failure as unavailable", async () => {
    const missing = answering(() => new Response("", { status: 404 }));
    expect(await fetchFeed(URL_, missing.fetchImpl)).toEqual([]);
    for (const status of [429, 403, 410, 503]) {
      const failing = answering(() => new Response("", { status }));
      await expect(fetchFeed(URL_, failing.fetchImpl)).rejects.toMatchObject({ status });
    }
    const empty = answering(() => new Response(null, { status: 200 }));
    await expect(fetchFeed(URL_, empty.fetchImpl)).rejects.toBeInstanceOf(FeedUnavailable);
  });

  it("reads an answer that isn't an Atom feed, or one over 1 MiB, as unavailable", async () => {
    // A consent or bot-challenge page can't vouch for "nothing new": the check lists in full.
    const page = answering(() => new Response("<html>a challenge</html>"));
    await expect(fetchFeed(URL_, page.fetchImpl)).rejects.toBeInstanceOf(FeedUnavailable);
    const huge = answering(() => new Response(Buffer.alloc(1024 * 1024 + 1, 0x20)));
    await expect(fetchFeed(URL_, huge.fetchImpl)).rejects.toBeInstanceOf(FeedUnavailable);
    const none = answering(() => new Response(atom()));
    expect(await fetchFeed(URL_, none.fetchImpl)).toEqual([]);
  });
});
