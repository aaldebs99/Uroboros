import type { FeedJson } from "../../db/schema.ts";
import { readCapped } from "../../shared/readCapped.ts";
import { type AtomEntry, parseAtom } from "./atom.ts";

/**
 * YouTube's public feed of a subscription's videos (docs/automation.md#checks): a plain request,
 * with no key or login, answering the 15 newest. A check reads it first, and lists with yt-dlp
 * only when it shows something new. Google caches it for 15 minutes.
 */

const FEED = "https://www.youtube.com/feeds/videos.xml";
const FEED_HOST = "www.youtube.com";
const MAX_BYTES = 1024 * 1024;
const FETCH_MS = 10_000;

const CHANNEL_ID = /^UC[\w-]{22}$/;
/**
 * A channel's uploads playlist (`UU…`, `UULF…` and so on), newest first like a channel tab. Any
 * other playlist's feed is its first 15 in the playlist's own order, where a video added at the end
 * never shows: such a playlist is listed in full.
 */
const UPLOADS_PLAYLIST = /^UU[\w-]{10,}$/;

/**
 * The uploads playlist YouTube keeps for each channel tab: the channel's id after `UC`, behind
 * `UULF` (videos without Shorts), `UUSH` (Shorts) or `UULV` (live streams).
 */
const TAB_PLAYLISTS: Record<string, string> = { videos: "UULF", shorts: "UUSH", streams: "UULV" };

/** What `feedUrlOf` needs of a subscription. */
export interface Watchable {
  kind: "channel" | "playlist";
  source_id: string;
}

/** The tab a channel feed lists, from its URL's last path segment. */
function tabOf(url: string): string | null {
  try {
    return new URL(url).pathname.split("/").filter(Boolean).at(-1)?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

/**
 * YouTube's feed of one followed listing, newest first: a channel tab's uploads playlist, or an
 * uploads playlist's own. None for a tab without one (Podcasts, Releases), any other playlist, or a
 * source id not of YouTube's shape: those are listed in full.
 */
export function feedUrlOf(sub: Watchable, feed: FeedJson): string | null {
  if (sub.kind === "playlist") {
    return UPLOADS_PLAYLIST.test(sub.source_id) ? `${FEED}?playlist_id=${sub.source_id}` : null;
  }
  if (!CHANNEL_ID.test(sub.source_id)) return null;
  const prefix = TAB_PLAYLISTS[tabOf(feed.url) ?? ""];
  return prefix === undefined ? null : `${FEED}?playlist_id=${prefix}${sub.source_id.slice(2)}`;
}

/** `fetch`, or a stand-in for it in tests. */
export type FetchFeed = (url: string, init: RequestInit) => Promise<Response>;

/**
 * The feed gave no answer that can vouch for "nothing new": any status but 200 or 404 (a 429, a
 * 403, a server error), or a body that isn't an Atom feed (a consent or bot-challenge page, one over
 * 1 MiB). A check then lists in full rather than go quiet.
 */
export class FeedUnavailable extends Error {
  readonly status: number;
  constructor(status: number, why = `answered ${String(status)}`) {
    super(`YouTube's feed ${why}`);
    this.status = status;
  }
}

/**
 * The videos in the feed at `url`, which must be YouTube's over https; none for a feed that doesn't
 * exist (404: a channel without Shorts has no Shorts playlist). It follows no redirect, gives up
 * after 10 s and reads at most 1 MiB. Throws `FeedUnavailable` for any other answer that isn't an
 * Atom feed, and as the fetch does (the network).
 */
export async function fetchFeed(url: string, fetchImpl: FetchFeed = fetch): Promise<AtomEntry[]> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.hostname !== FEED_HOST) {
    throw new Error(`not YouTube's feed: ${url}`);
  }
  const res = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(FETCH_MS) });
  if (res.status === 404) {
    await res.body?.cancel();
    return [];
  }
  if (res.status !== 200 || res.body === null) {
    await res.body?.cancel();
    throw new FeedUnavailable(res.status);
  }
  const bytes = await readCapped(res.body, MAX_BYTES);
  if (bytes === null) throw new FeedUnavailable(res.status, "answered over 1 MiB");
  const text = bytes.toString("utf8");
  if (!/<feed\b/.test(text)) throw new FeedUnavailable(res.status, "answered something not Atom");
  return parseAtom(text).entries;
}
