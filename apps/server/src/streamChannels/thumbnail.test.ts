import { describe, expect, it } from "vitest";
import { type FetchImage, fetchThumbnail, liveThumbnailUrl } from "./thumbnail.ts";

/** Which image a saved channel's live check keeps, and where it may come from (docs/streams.md#channels). */

type Info = Parameters<typeof liveThumbnailUrl>[1];
const info = (o: Partial<Info>): Info =>
  ({ kind: "video", id: "x", thumbnail: null, thumbnails: [], channelId: null, ...o }) as Info;

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);

describe("liveThumbnailUrl", () => {
  it("takes Twitch's preview at 1280x720", () => {
    const twitch = info({
      thumbnail: "https://static-cdn.jtvnw.net/previews-ttv/live_user_lofigirl-0x0.jpg",
    });
    expect(liveThumbnailUrl("twitch", twitch, true)).toBe(
      "https://static-cdn.jtvnw.net/previews-ttv/live_user_lofigirl-1280x720.jpg",
    );
  });

  it("takes YouTube's live image of the broadcast, or a scheduled one's own thumbnail", () => {
    const yt = info({
      id: "53SxFKpbKDE",
      thumbnail: "https://i.ytimg.com/vi/53SxFKpbKDE/maxresdefault.jpg",
    });
    expect(liveThumbnailUrl("youtube", yt, true)).toBe(
      "https://i.ytimg.com/vi/53SxFKpbKDE/hq720_live.jpg",
    );
    expect(liveThumbnailUrl("youtube", yt, false)).toBe(
      "https://i.ytimg.com/vi/53SxFKpbKDE/maxresdefault.jpg",
    );
    expect(liveThumbnailUrl("youtube", info({ id: "../../x" }), true)).toBeNull();
  });

  it("builds Kick's from its numeric channel id, as yt-dlp gives none", () => {
    expect(liveThumbnailUrl("kick", info({ channelId: "668" }), true)).toBe(
      "https://web.kick.com/api/v1/channels/668/thumbnail.jpeg?height=720",
    );
    expect(liveThumbnailUrl("kick", info({ channelId: "668/../x" }), true)).toBeNull();
    expect(liveThumbnailUrl("kick", info({}), true)).toBeNull();
  });

  it("takes none from another site, nor from a host it doesn't know", () => {
    const elsewhere = info({ thumbnail: "https://cdn.example.com/live.jpg" });
    expect(liveThumbnailUrl("example.com", elsewhere, true)).toBeNull();
    expect(liveThumbnailUrl("twitch", elsewhere, true)).toBeNull();
    const internal = info({ thumbnail: "http://169.254.169.254/latest-0x0.jpg" });
    expect(liveThumbnailUrl("twitch", internal, true)).toBeNull();
    expect(liveThumbnailUrl("youtube", internal, false)).toBeNull();
  });
});

/** A fetch answering `res`, noting what it was asked. */
function answering(res: () => Response) {
  const asked: { url: string; init: RequestInit }[] = [];
  const fetchImage: FetchImage = (url, init) => {
    asked.push({ url, init });
    return Promise.resolve(res());
  };
  return { asked, fetchImage };
}

const TWITCH = "https://static-cdn.jtvnw.net/previews-ttv/live_user_x-1280x720.jpg";

describe("fetchThumbnail", () => {
  it("fetches an image over https from a known host, following no redirect", async () => {
    const f = answering(() => new Response(JPEG));
    expect(await fetchThumbnail(TWITCH, f.fetchImage)).toEqual({ bytes: JPEG, ext: "jpg" });
    expect(f.asked[0]?.init.redirect).toBe("error");
    expect(f.asked[0]?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("asks nothing of http or another host", async () => {
    const f = answering(() => new Response(JPEG));
    expect(await fetchThumbnail(TWITCH.replace("https:", "http:"), f.fetchImage)).toBeNull();
    expect(await fetchThumbnail("https://example.com/x.jpg", f.fetchImage)).toBeNull();
    expect(f.asked).toEqual([]);
  });

  it("takes no answer but a 200 image under 1 MiB", async () => {
    const notFound = answering(() => new Response(JPEG, { status: 404 }));
    expect(await fetchThumbnail(TWITCH, notFound.fetchImage)).toBeNull();
    const page = answering(() => new Response("<html>a challenge</html>"));
    expect(await fetchThumbnail(TWITCH, page.fetchImage)).toBeNull();
    const huge = answering(() => new Response(Buffer.concat([JPEG, Buffer.alloc(1024 * 1024)])));
    expect(await fetchThumbnail(TWITCH, huge.fetchImage)).toBeNull();
  });
});
