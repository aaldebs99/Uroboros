import type { Subscription } from "@uroboros/contract";

/**
 * Whether the form offers Push from YouTube as a way to check (docs/automation.md#checks): a YouTube
 * channel's, on a server with a public URL for Google's hub to call back on.
 */
export const pushOffered = (youtube: boolean, kind: "channel" | "playlist", websub: boolean) =>
  youtube && kind === "channel" && websub;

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
