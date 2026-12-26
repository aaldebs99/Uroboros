import type { SponsorBlockColors, SponsorBlockLabel } from "@uroboros/contract";

/**
 * A whole-video label's badge colors (docs/automation.md#sponsorblock): its fill is the person's
 * own color for the label, as the timeline's bands are, so the badge is the one other place a
 * color comes from data rather than a token.
 */

/** The person's color for `label`: its category's, Exclusive Access's of its own. */
export const labelColor = (label: SponsorBlockLabel, colors: SponsorBlockColors): string =>
  colors[label];

/** A channel's share of a color's relative luminance (WCAG 2), from its sRGB byte. */
function linear(byte: number): number {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Black or white, whichever contrasts more with `hex` (`#rrggbb`), for text on it. */
export function readableOn(hex: string): "#000000" | "#ffffff" {
  const byte = (at: number) => parseInt(hex.slice(at, at + 2), 16);
  const lum = 0.2126 * linear(byte(1)) + 0.7152 * linear(byte(3)) + 0.0722 * linear(byte(5));
  // Contrast with black is (L + 0.05) / 0.05, with white 1.05 / (L + 0.05).
  return (lum + 0.05) / 0.05 >= 1.05 / (lum + 0.05) ? "#000000" : "#ffffff";
}
