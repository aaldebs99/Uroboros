import type { PlayQueue } from "@/library/UpNext";

/**
 * What the player plays (docs/library.md "Mini player"), as its page or the mini player asks for it.
 */
export type PlaybackSource = ItemSource | StreamSource;

export interface ItemSource {
  kind: "item";
  entryId: string;
  /** Where to start, over where the person left off. */
  startAt: number | null;
  /** The playlist it plays in, whose next video follows it. */
  queue: PlayQueue | null;
  /** A saved clip played on its own (`?clip=`). */
  savedClipId: string | null;
}

export interface StreamSource {
  kind: "stream";
  viewId: string;
}

/**
 * Whether the player playing `now` is the one a page wants: the same video, or stream, unless the
 * page asks for a moment the player didn't start at. A page opened again on what plays (from the
 * mini player, or the library) goes on with it.
 */
export function goesOn(now: PlaybackSource, wanted: PlaybackSource): boolean {
  if (now.kind === "stream" || wanted.kind === "stream") {
    return now.kind === "stream" && wanted.kind === "stream" && now.viewId === wanted.viewId;
  }
  return (
    now.entryId === wanted.entryId &&
    now.savedClipId === wanted.savedClipId &&
    (wanted.startAt === null || wanted.startAt === now.startAt)
  );
}

/** For the player's React key: another source is another player. */
export function sourceKey(s: PlaybackSource): string {
  return s.kind === "stream"
    ? `stream ${s.viewId}`
    : `item ${s.entryId}@${String(s.startAt)}@${s.savedClipId ?? ""}`;
}

/** The watch page's search for an item: its playlist, or its saved clip. */
export function searchOf(s: ItemSource): Record<string, string> {
  return {
    ...(s.queue === null ? {} : { [s.queue.kind === "playlist" ? "list" : "share"]: s.queue.id }),
    ...(s.savedClipId === null ? {} : { clip: s.savedClipId }),
  };
}
