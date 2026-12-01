import { DEFAULT_LIVE_CHECK_MINUTES, LIVE_CHECK_CHOICES } from "@uroboros/contract";

/**
 * How often a saved stream channel is checked in the background (docs/streams.md#channels): the
 * rates offered, as a select's values ("off" for never), and how each is said.
 */

export const OFF = "off";
export const DEFAULT_RATE = String(DEFAULT_LIVE_CHECK_MINUTES);

/** A rate as a select's value. */
export const rateValue = (minutes: number | null): string =>
  minutes === null ? OFF : String(minutes);

/** A select's value as a rate. */
export const rateOf = (value: string): number | null => (value === OFF ? null : Number(value));

/**
 * "Every minute", "Every 5 minutes", "Every hour", "When I look" (never in the background: Streams
 * and the Library ask for a check as they open).
 */
export function rateLabel(minutes: number | null): string {
  if (minutes === null) return "When I look";
  if (minutes === 1) return "Every minute";
  if (minutes === 60) return "Every hour";
  if (minutes % 60 === 0) return `Every ${String(minutes / 60)} hours`;
  return `Every ${String(minutes)} minutes`;
}

/** The rates to pick from, fastest first then never, with `current` among them if it isn't one. */
export function rateChoices(current: number | null = null): (number | null)[] {
  const offered: number[] = [...LIVE_CHECK_CHOICES];
  if (current !== null && !offered.includes(current)) offered.push(current);
  return [...offered.sort((a, b) => a - b), null];
}
