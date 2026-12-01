import type { StreamMode, StreamView } from "@uroboros/contract";

import { playingLabel } from "./streamQualities";

/**
 * The words of a stream's Stats panel (docs/streams.md) that the page knows rather than reads off
 * the player. Pure, so each is tested alone.
 */

const MODES: Record<StreamMode, string> = {
  live: "Live stream",
  on_demand: "Video on demand",
};

/** How a stream plays, the panel's first line: live or on demand, at the quality it plays. */
export function streamPlayback(view: Pick<StreamView, "mode" | "quality" | "offers">): string {
  const kind = view.mode === null ? "Stream" : MODES[view.mode];
  return `${kind} · ${playingLabel(view)}`;
}

/**
 * Where a stream's parts are, beside its multivariant playlist (`…/seg-N.m4s`), so the panel's
 * Network line reports their downloads; none before the stream has a playlist.
 */
export function streamParts(masterUrl: string | null): string | null {
  return masterUrl === null ? null : masterUrl.replace(/\/master\.m3u8$/, "");
}
