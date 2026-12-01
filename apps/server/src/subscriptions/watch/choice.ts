import type { SubscriptionWatch, SubscriptionWatching } from "@uroboros/contract";
import { ApiError } from "../../api/errors.ts";

/**
 * A subscription's watch choice (docs/automation.md#watching-for-new-videos): which it may pick,
 * its default, and what is in effect.
 */

/** The extractors of a YouTube source: a channel's videos', or a playlist's listing's. */
export const YOUTUBE_EXTRACTORS: readonly string[] = ["youtube", "youtubetab"];

interface Source {
  kind: "channel" | "playlist";
  extractor: string;
}

/** Push is a YouTube channel's, with a public URL for the hub to call back on. */
const pushable = (src: Source, publicBaseUrl: string | null | undefined): boolean =>
  src.kind === "channel" && YOUTUBE_EXTRACTORS.includes(src.extractor) && Boolean(publicBaseUrl);

/** Refuses push where it can't work (400), saying why. */
export function checkWatch(
  watch: SubscriptionWatch | undefined,
  src: Source,
  publicBaseUrl: string | null | undefined,
): void {
  if (watch !== "push" || pushable(src, publicBaseUrl)) return;
  if (src.kind !== "channel" || !YOUTUBE_EXTRACTORS.includes(src.extractor)) {
    throw new ApiError("bad_request", "Push works for YouTube channels only");
  }
  throw new ApiError(
    "bad_request",
    "Push needs UROBOROS_PUBLIC_BASE_URL, for YouTube's hub to call back on",
  );
}

/** A new subscription's choice when it names none: push where it works, else the feed. */
export const defaultWatch = (src: Source, publicBaseUrl: string | null | undefined) =>
  pushable(src, publicBaseUrl) ? ("push" as const) : ("feed" as const);

/** What `watchingOf` needs: the row, and its channel's hub subscription as `listedQuery` reads it. */
export interface WatchedRow extends Source {
  enabled: boolean;
  interval_minutes: number | null;
  cron: string | null;
  watch: SubscriptionWatch;
  /** `push` while the hub's subscription stands, `confirming` before it is verified, else null. */
  push_state: "push" | "confirming" | null;
}

/** How the subscription watches now. */
export function watchingOf(row: WatchedRow): SubscriptionWatching {
  const scheduled = row.interval_minutes !== null || row.cron !== null;
  if (!YOUTUBE_EXTRACTORS.includes(row.extractor) || !row.enabled || !scheduled) return "none";
  if (row.watch === "push" && row.kind === "channel" && row.push_state !== null) {
    return row.push_state;
  }
  return "feed";
}
