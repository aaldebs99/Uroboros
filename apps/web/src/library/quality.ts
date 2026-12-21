import type { PlaybackFacts } from "@uroboros/contract";

import type { QualityChoice } from "./QualityMenu";

/** Short sides better known by their K. */
const NAMED: Readonly<Record<number, string>> = { 2160: "4K", 4320: "8K" };

/**
 * Original with its size, by the short side as the rungs are: "Original (1080p)", "Original (4K)";
 * just "Original" while the size isn't known (audio, or a file not probed).
 */
export function originalLabel(width: number | null, height: number | null): string {
  if (width === null || height === null) return "Original";
  const short = Math.min(width, height);
  return `Original (${NAMED[short] ?? `${String(short)}p`})`;
}

/** The Quality menu's choices: Original, then the rungs the video offers (docs/transcoding.md). */
export function qualityChoices(
  facts: Pick<PlaybackFacts, "qualities" | "width" | "height">,
): QualityChoice[] {
  return [
    { value: "original", label: originalLabel(facts.width, facts.height) },
    ...facts.qualities.map((q) => ({ value: q, label: `${q}p` })),
  ];
}
