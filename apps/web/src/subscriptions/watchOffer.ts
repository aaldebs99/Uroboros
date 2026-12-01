import type { Subscription } from "@uroboros/contract";

/**
 * Which ways of watching for new videos the form offers (docs/automation.md#watching-for-new-videos):
 * `push` (Push from YouTube or the feed: a YouTube channel, on a server with a public URL), `feed`
 * (YouTube's feed only: a playlist, or no public URL), or `none` (another site's).
 */
export type WatchOffer = "push" | "feed" | "none";

/** Whether `url` is YouTube's, as a link pasted to subscribe is. */
export function isYouTubeUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^(www|m|music)\./, "");
    return host === "youtube.com" || host === "youtu.be";
  } catch {
    return false;
  }
}

/** Whether a subscription follows YouTube: a channel's videos, or a playlist's listing. */
export const isYouTubeSource = (sub: Pick<Subscription, "extractor">): boolean =>
  sub.extractor === "youtube" || sub.extractor === "youtubetab";

export function watchOffer(
  youtube: boolean,
  kind: "channel" | "playlist",
  websub: boolean,
): WatchOffer {
  if (!youtube) return "none";
  return kind === "channel" && websub ? "push" : "feed";
}
