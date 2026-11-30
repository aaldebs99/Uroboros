import type { StreamQuality } from "@uroboros/contract";

/**
 * The qualities a stream offers, best first, as the Stream dialog lists them: video is never
 * encoded, so the tallest H.264 there is, or up to each height. A list, since the contract enum's
 * `options` put the heights first (integer-like keys come first in an object).
 */
export const STREAM_QUALITIES: readonly StreamQuality[] = ["best", "1080", "720", "480", "audio"];

/** What each is called, where people pick one (the Stream dialog) and see it (the Stats panel). */
export const STREAM_QUALITY_LABELS: Record<StreamQuality, string> = {
  best: "Best available",
  "1080": "Best up to 1080p",
  "720": "720p",
  "480": "480p",
  audio: "Audio only",
};
