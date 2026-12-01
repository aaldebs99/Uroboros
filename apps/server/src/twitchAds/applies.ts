import type { TwitchAdsSettings } from "@uroboros/contract";

/** yt-dlp's extractor for a Twitch channel's live broadcast. */
export const TWITCH_LIVE_EXTRACTOR = "twitch:stream";

/**
 * The proxy servers a pull skips Twitch's ads through (docs/streams.md "Twitch ads"): those of the
 * person it is for, on a Twitch live stream whose person skips them; null for any other pull, which
 * other people's choices then never split.
 */
export function relayProxiesFor(
  stream: { mode: string; extractor: string },
  settings: TwitchAdsSettings,
): string[] | null {
  if (stream.mode !== "live" || stream.extractor !== TWITCH_LIVE_EXTRACTOR) return null;
  return settings.skip && settings.proxies.length > 0 ? [...settings.proxies] : null;
}
