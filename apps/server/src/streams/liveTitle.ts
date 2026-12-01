import type { ProbeResult } from "@uroboros/ytdlp";

/**
 * A broadcast's title as its site shows it. yt-dlp's title for a live broadcast ends in the time it
 * was asked (" 2026-12-01 02:21"), which goes; and Twitch's names the channel ("LofiGirl (live)"),
 * the stream's own title being its description.
 */

const ASKED_AT = / \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

export function broadcastTitle(info: ProbeResult): string | null {
  if (info.kind !== "video") return info.title;
  if (info.extractor === "twitch:stream") {
    const streamTitle = info.description?.split("\n")[0]?.trim();
    if (streamTitle !== undefined && streamTitle !== "") return streamTitle;
  }
  const title = info.title;
  return title === null || info.liveStatus !== "is_live" ? title : title.replace(ASKED_AT, "");
}
