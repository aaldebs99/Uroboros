import { describe, expect, it } from "vitest";
import { atom, atomEntry } from "../../../test/atom.ts";
import { type FetchFeed, FeedUnavailable, feedUrls, fetchFeed } from "./feed.ts";

/** Which of YouTube's feeds a subscription looks at, and how (docs/automation.md). */

const CHANNEL = "UCSMOQeBJ2RAnuFungnQOxLg";
const FEED = "https://www.youtube.com/feeds/videos.xml";
const tab = (name: string, url: string) => ({ name, url });

describe("feedUrls", () => {
  it("looks at each followed channel tab's uploads playlist", () => {
    const urls = feedUrls({
      kind: "channel",
      source_id: CHANNEL,
      feeds: [
        tab("Videos", "https://www.youtube.com/@BlenderOfficial/videos"),
        tab("Shorts", `https://www.youtube.com/channel/${CHANNEL}/shorts`),
        tab("Live", "https://www.youtube.com/@BlenderOfficial/streams"),
        tab("Podcasts", "https://www.youtube.com/@BlenderOfficial/podcasts"),
      ],
    });
    expect(urls).toEqual([
      `${FEED}?playlist_id=UULFSMOQeBJ2RAnuFungnQOxLg`,
      `${FEED}?playlist_id=UUSHSMOQeBJ2RAnuFungnQOxLg`,
      `${FEED}?playlist_id=UULVSMOQeBJ2RAnuFungnQOxLg`,
    ]);
  });

  it("looks at a playlist's own feed", () => {
    const id = "PLa1F2ddGya_8NhFM-rx_xh5SlIGbHyrZZ";
    expect(feedUrls({ kind: "playlist", source_id: id, feeds: [] })).toEqual([
      `${FEED}?playlist_id=${id}`,
    ]);
  });

  it("has none for an id not of YouTube's shape, or a mix", () => {
    const videos = [tab("Videos", "https://www.youtube.com/@b/videos")];
    expect(feedUrls({ kind: "channel", source_id: "@b", feeds: videos })).toEqual([]);
    expect(feedUrls({ kind: "channel", source_id: "UC1&x=y", feeds: videos })).toEqual([]);
    expect(feedUrls({ kind: "playlist", source_id: "RDMMxyz12345678", feeds: [] })).toEqual([]);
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

  it("reads a feed that doesn't exist as empty, and a 429 or server error as unavailable", async () => {
    const missing = answering(() => new Response("", { status: 404 }));
    expect(await fetchFeed(URL_, missing.fetchImpl)).toEqual([]);
    const limited = answering(() => new Response("", { status: 429 }));
    await expect(fetchFeed(URL_, limited.fetchImpl)).rejects.toBeInstanceOf(FeedUnavailable);
    const broken = answering(() => new Response("", { status: 503 }));
    await expect(fetchFeed(URL_, broken.fetchImpl)).rejects.toMatchObject({ status: 503 });
  });

  it("reads nothing from a body over 1 MiB", async () => {
    const huge = answering(() => new Response(Buffer.alloc(1024 * 1024 + 1, 0x20)));
    expect(await fetchFeed(URL_, huge.fetchImpl)).toEqual([]);
  });
});
