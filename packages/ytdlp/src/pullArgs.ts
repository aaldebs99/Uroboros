import { FRAGMENTS } from "./ffmpegArgs.ts";

/**
 * A stream's pull (docs/streams.md): yt-dlp writes the video on stdout (MPEG-TS, or Matroska for
 * AV1 and VP9), and ffmpeg copies it into fragmented MP4 that the server cuts into HLS parts.
 * Nothing is encoded but audio that isn't AAC.
 */

/**
 * A stream's quality: `best`, the tallest video the source has; a height it offers (`1080`, the
 * shorter side, as yt-dlp's `res` counts it); or `audio`, the audio alone.
 */
export type StreamQuality = string;

/** The video a stream copies: H.264, or AV1 or VP9 for a browser that decodes them. */
export type StreamVideoCodec = "h264" | "av1" | "vp9";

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
  /**
   * The video's codec, as the probe picked it: the pull takes only that one, so a fresh
   * extraction can't hand over another its pipe can't carry. A live stream's is H.264.
   */
  videoCodec: StreamVideoCodec;
}

/** Seconds as an argument: at most three decimals, no trailing zeros. */
const seconds = (s: number): string => String(Math.round(s * 1000) / 1000);

/** yt-dlp's names for each codec's formats (`vcodec`), at the start: `avc1.64002A`, `vp9`. */
const VCODECS: Record<StreamVideoCodec, string> = { h264: "avc1|h264", av1: "av01", vp9: "vp0?9" };
const CODEC_ORDER: readonly StreamVideoCodec[] = ["h264", "av1", "vp9"];

/**
 * The formats a stream takes: the tallest video of `codecs` (any height for `best`, else that
 * height, or the tallest under it) with the best AAC, or the best audio. Video is copied, never encoded, so only
 * the codecs the viewer's browser decodes count; at one height yt-dlp's own order picks AV1, then
 * VP9, then H.264. Only SDR: HDR (YouTube's 10-bit AV1, `vp09.02`) shows washed out on most
 * screens. A format whose codec yt-dlp doesn't know counts too (`~=?`), as a site's often has
 * none, and the probe's plan refuses anything it can't copy. Stereo audio comes first where the
 * site has it: yt-dlp ranks channels above codecs, so YouTube's AAC 5.1 beat its stereo, which
 * browsers play as it is, and ffmpeg read seconds of the 5.1 before writing anything.
 */
export function streamFormatArgs(
  quality: StreamQuality,
  codecs: readonly StreamVideoCodec[],
): string[] {
  if (quality === "audio") {
    return ["--format", "ba[audio_channels<=2]/ba/b", "--format-sort=acodec:aac"];
  }
  const names = CODEC_ORDER.filter((c) => codecs.includes(c)).map((c) => VCODECS[c]);
  const video = `bv*[vcodec~=?'^(${names.join("|")})'][dynamic_range=SDR]`;
  const height = quality === "best" ? "res" : `res:${quality}`;
  return [
    "--format",
    `${video}+ba[audio_channels<=2]/${video}+ba/b`,
    `--format-sort=${height},fps,vcodec,acodec:aac`,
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

/** Whether a pull's video comes over its pipe as Matroska: AV1 and VP9 on demand. */
const overMatroska = (p: PullPlan): boolean => !p.live && p.videoCodec !== "h264";

/**
 * yt-dlp's own arguments for a pull. Its ffmpeg downloader writes MPEG-TS on stdout (its native
 * ones would write the raw format), audio alone too; AV1 and VP9, which MPEG-TS can't carry
 * (ffmpeg writes them as unreadable data), come as Matroska. H.264 stays MPEG-TS: a Twitch VOD's ADTS audio can't start
 * a Matroska file. A live stream starts a few segments behind its edge; a video on demand keeps
 * the source's timestamps, so a period that starts part-way in sits where it belongs on the
 * video's timeline, counted from 0 (`-start_at_zero`: a Twitch VOD's clock is its broadcast's, a
 * minute in or more), and is read in ranges so it comes as fast as the network does.
 */
export function pullYtdlpArgs(p: PullPlan): string[] {
  return [
    "--output",
    "-",
    "--downloader",
    "ffmpeg",
    "--no-playlist",
    "--no-progress",
    ...streamFormatArgs(p.quality, [p.videoCodec]),
    ...(p.live
      ? ["--downloader-args", `ffmpeg_i:-live_start_index -${String(LIVE_START_SEGMENTS)}`]
      : [
          "--downloader-args",
          // One argument: a second ffmpeg_o would replace it. yt-dlp puts it after its own -f,
          // which it takes from the format's extension: an m4a (YouTube's AAC alone) would be
          // the ipod muxer, which can't write to a pipe.
          `ffmpeg_o:-copyts -start_at_zero -muxdelay 0 -muxpreload 0 -f ${overMatroska(p) ? "matroska" : "mpegts"}`,
          "--downloader-args",
          `ffmpeg_i:-request_size ${String(REQUEST_BYTES)}`,
        ]),
    ...(!p.live && p.from > 0 ? ["--download-sections", `*${seconds(p.from)}-inf`] : []),
  ];
}

/**
 * How long a fragment may run between keyframes, in microseconds. Each also ends at a keyframe
 * (`+frag_keyframe`, video), so a part's end shows as soon as its keyframe does, not one keyframe
 * later: ffmpeg writes a fragment out only once the next one starts. A live stream's are its
 * low-latency partial segments (EXT-X-PART), listed as they come: under 0.9 s each stays inside
 * the playlist's 1 s part target whatever the frame rate (ffmpeg ends one before the packet that
 * would reach it). A video on demand's come every second, audio alone's every 2 s.
 */
function fragmentMicros(p: PullPlan): string {
  if (p.live) return "900000";
  return p.quality === "audio" ? "2000000" : "1000000";
}

/**
 * The init waits for the first packets (`delay_moov`): copied AAC's AudioSpecificConfig comes from
 * `aac_adtstoasc` reading the first ADTS packet, and an init written before it has none, which
 * browsers refuse (Chrome's MSE: "stream parsing failed").
 */
const PULL_FRAGMENTS = `+delay_moov${FRAGMENTS}`;

/**
 * Drops audio from before zero: an encoder's priming, 0.1 s of HE-AAC's (Instagram's). A fragment
 * can't start there, so it is written back as starting at 0 (the server's `Fmp4Reader`), where it
 * overlaps the next one's audio; Chrome then shows no video until the next keyframe.
 */
const DROP_BEFORE_ZERO = "noise=drop=lt(pts\\,0)";

/**
 * The filters a pull's audio goes through. On demand, the drop comes first: `aac_adtstoasc` puts
 * the AAC's config on the first packet it sees, which must not be dropped after. A live stream's
 * keeps all of its audio: a restart's offset is added after the filters, so its first packets
 * may be before zero here and still belong on the timeline.
 */
function audioFilters(p: PullPlan): string[] {
  const filters = [
    ...(p.live ? [] : [DROP_BEFORE_ZERO]),
    ...(p.copyAudio && !overMatroska(p) ? ["aac_adtstoasc"] : []),
  ];
  return filters.length === 0 ? [] : ["-bsf:a", filters.join(",")];
}

/**
 * ffmpeg's arguments for a pull: it reads only the container yt-dlp writes from the pipe (MPEG-TS,
 * or Matroska for AV1 and VP9; docs/downloads.md "What a download can reach") and writes
 * fragmented MP4, a fragment from every keyframe (every 2 s of audio alone), bit-exact so a
 * restarted pull's init comes out the same. Copied AAC comes as ADTS in MPEG-TS alone.
 */
export function pullFfmpegArgs(p: PullPlan): string[] {
  const video = p.quality !== "audio";
  const input = overMatroska(p) ? "matroska" : "mpegts";
  return [
    "-hide_banner",
    "-v",
    "error",
    ...(p.live ? [] : ["-copyts"]),
    "-format_whitelist",
    input,
    "-protocol_whitelist",
    "pipe",
    "-f",
    input,
    "-i",
    "pipe:0",
    ...(video ? ["-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy"] : ["-map", "0:a:0"]),
    ...(p.copyAudio ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "160k", "-ac", "2"]),
    ...audioFilters(p),
    ...(p.offset > 0 ? ["-output_ts_offset", seconds(p.offset)] : []),
    "-avoid_negative_ts",
    "disabled",
    "-f",
    "mp4",
    "-movflags",
    video ? `+frag_keyframe${PULL_FRAGMENTS}` : PULL_FRAGMENTS,
    "-frag_duration",
    fragmentMicros(p),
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
