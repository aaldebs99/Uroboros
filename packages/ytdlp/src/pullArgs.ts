import { FRAGMENTS } from "./ffmpegArgs.ts";

/**
 * A stream's pull (docs/streams.md): yt-dlp writes the video as MPEG-TS on stdout, and ffmpeg
 * copies it into fragmented MP4 that the server cuts into HLS parts. Nothing is encoded but audio
 * that isn't AAC.
 */

/** What a person picks for a stream: the highest video height, or the audio alone. */
export type StreamQuality = "best" | "1080" | "720" | "480" | "audio";

export interface PullPlan {
  quality: StreamQuality;
  /** A live stream, followed at its live edge; otherwise a video on demand. */
  live: boolean;
  /** On demand: the second this period starts at (0: from the start). */
  from: number;
  /** Live: seconds added to every timestamp, so a restarted pull continues one timeline. */
  offset: number;
  /** Whether the source's audio is AAC, and copied; otherwise it is encoded to AAC. */
  copyAudio: boolean;
}

/** Seconds as an argument: at most three decimals, no trailing zeros. */
const seconds = (s: number): string => String(Math.round(s * 1000) / 1000);

/**
 * The formats a stream takes: the best H.264 and AAC up to the height (any height for `best`), or
 * the best audio. H.264 sorts before the height, since video is copied, never encoded: a taller
 * VP9 or AV1 format would only be refused, so the tallest H.264 one wins. Stereo audio comes first
 * where the site has it: yt-dlp ranks channels above codecs, so YouTube's AAC 5.1 beat its stereo,
 * which browsers play as it is, and ffmpeg read seconds of the 5.1 before writing anything.
 */
export function streamFormatArgs(quality: StreamQuality): string[] {
  if (quality === "audio") {
    return ["--format", "ba[audio_channels<=2]/ba/b", "--format-sort=acodec:aac"];
  }
  const height = quality === "best" ? "res" : `res:${quality}`;
  return [
    "--format",
    "bv*+ba[audio_channels<=2]/bv*+ba/b",
    `--format-sort=vcodec:h264,${height},acodec:aac`,
  ];
}

/**
 * How far behind a live stream's edge its pull starts, in its playlist's segments. ffmpeg's own
 * three (6 s on Twitch and Kick) can't hold a 6 s part and the keyframe that ends it, so the first
 * part waited on the broadcast itself; five arrive at once (docs/streams.md "How fast it starts").
 */
const LIVE_START_SEGMENTS = 5;

/**
 * The most a video on demand's ffmpeg asks a server for at once, in bytes: YouTube holds one
 * open-ended request to about twice the video's bitrate, but sends each 10 MB range at once (what
 * yt-dlp's own downloader asks for). A server that ignores ranges answers the first in full.
 */
const REQUEST_BYTES = 10 * 1024 * 1024;

/**
 * yt-dlp's own arguments for a pull. Its ffmpeg downloader writes MPEG-TS on stdout (its native
 * ones would write the raw format). A live stream starts a few segments behind its edge; a video
 * on demand keeps the source's timestamps, so a period that starts part-way in sits where it
 * belongs on the video's timeline, counted from 0 (`-start_at_zero`: a Twitch VOD's clock is its
 * broadcast's, a minute in or more), and is read in ranges so it comes as fast as the network does.
 */
export function pullYtdlpArgs(p: PullPlan): string[] {
  return [
    "--output",
    "-",
    "--downloader",
    "ffmpeg",
    "--no-playlist",
    "--no-progress",
    ...streamFormatArgs(p.quality),
    ...(p.live
      ? ["--downloader-args", `ffmpeg_i:-live_start_index -${String(LIVE_START_SEGMENTS)}`]
      : [
          "--downloader-args",
          "ffmpeg_o:-copyts -start_at_zero -muxdelay 0 -muxpreload 0",
          "--downloader-args",
          `ffmpeg_i:-request_size ${String(REQUEST_BYTES)}`,
        ]),
    ...(!p.live && p.from > 0 ? ["--download-sections", `*${seconds(p.from)}-inf`] : []),
  ];
}

/**
 * The init waits for the first packets (`delay_moov`): copied AAC's AudioSpecificConfig comes from
 * `aac_adtstoasc` reading the first ADTS packet, and an init written before it has none, which
 * browsers refuse (Chrome's MSE: "stream parsing failed").
 */
const PULL_FRAGMENTS = `+delay_moov${FRAGMENTS}`;

/**
 * ffmpeg's arguments for a pull: it reads only MPEG-TS from the pipe (docs/downloads.md "What a
 * download can reach") and writes fragmented MP4, a fragment from every keyframe (every 2 s of
 * audio alone), bit-exact so a restarted pull's init comes out the same.
 */
export function pullFfmpegArgs(p: PullPlan): string[] {
  const video = p.quality !== "audio";
  return [
    "-hide_banner",
    "-v",
    "error",
    ...(p.live ? [] : ["-copyts"]),
    "-format_whitelist",
    "mpegts",
    "-protocol_whitelist",
    "pipe",
    "-f",
    "mpegts",
    "-i",
    "pipe:0",
    ...(video ? ["-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy"] : ["-map", "0:a:0"]),
    ...(p.copyAudio
      ? ["-c:a", "copy", "-bsf:a", "aac_adtstoasc"]
      : ["-c:a", "aac", "-b:a", "160k", "-ac", "2"]),
    ...(p.offset > 0 ? ["-output_ts_offset", seconds(p.offset)] : []),
    "-avoid_negative_ts",
    "disabled",
    "-f",
    "mp4",
    "-movflags",
    video ? `+frag_keyframe${PULL_FRAGMENTS}` : PULL_FRAGMENTS,
    // A video on demand also cuts a fragment every second between keyframes, so a part's end
    // shows as soon as its keyframe does, not one keyframe later; a live stream's stay at
    // keyframes, as its timeline mends whole fragments (src/streams/liveTimeline.ts).
    ...(video ? (p.live ? [] : ["-frag_duration", "1000000"]) : ["-frag_duration", "2000000"]),
    "-use_editlist",
    "0",
    "-fflags",
    "+bitexact",
    ...(video ? ["-flags:v", "+bitexact"] : []),
    "-flags:a",
    "+bitexact",
    "pipe:1",
  ];
}
