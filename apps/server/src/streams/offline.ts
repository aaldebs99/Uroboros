import { YtDlpError } from "@uroboros/ytdlp";

/** How sites say a channel isn't live: Twitch, YouTube's /live of a channel that isn't. */
const OFFLINE = /not currently live|channel is offline|is not live|isn't live|not live now/i;

/** Whether yt-dlp failed because the channel isn't live (docs/streams.md). */
export function isOffline(err: unknown): err is YtDlpError {
  return err instanceof YtDlpError && err.stderrTail.some((line) => OFFLINE.test(line));
}
