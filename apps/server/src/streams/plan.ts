import type { StreamQuality } from "@uroboros/contract";
import type { Format, ProbeResult } from "@uroboros/ytdlp";

/** What a stream's probe decides (docs/streams.md): live or on demand, and how it is pulled. */

/** How a stream's pull runs, kept on its row; the master playlist names its codecs and size. */
export interface StreamPlan {
  hasVideo: boolean;
  /** Whether the source's audio is AAC, copied; otherwise it is encoded to AAC. */
  copyAudio: boolean;
  /** RFC 6381 strings of what the parts carry. */
  codecs: string[];
  width: number | null;
  height: number | null;
  /** Peak bits per second, as yt-dlp's formats say (or a guess by height). */
  bandwidth: number;
}

export type StreamOutcome =
  | { kind: "not_a_stream" }
  | { kind: "upcoming"; releaseAt: Date | null }
  | { kind: "unsupported"; message: string }
  | { kind: "stream"; mode: "live" | "on_demand"; plan: StreamPlan };

/** The bandwidth a stream is taken to need when its formats don't say, by height. */
const GUESSED_BANDWIDTH: Record<StreamQuality, number> = {
  best: 9_000_000,
  "1080": 6_000_000,
  "720": 3_500_000,
  "480": 1_500_000,
  audio: 192_000,
};
/** An AAC stream's RFC 6381 string, for audio this pull encodes or a site calls just "aac". */
const AAC = "mp4a.40.2";
/** H.264 High for a site that calls its video just "h264". */
const H264 = "avc1.640028";

const hasCodec = (codec: string | null): codec is string => codec !== null && codec !== "none";
const isH264 = (vcodec: string) => vcodec.startsWith("avc1") || vcodec === "h264";
const isAac = (acodec: string) => acodec.startsWith("mp4a") || acodec === "aac";

/** A format with audio: a known codec, or an audio-only format whose codec yt-dlp doesn't know. */
const carriesAudio = (f: Format): boolean =>
  (f.acodec !== null && f.acodec !== "none") || (f.vcodec === "none" && f.acodec === null);

/** The formats yt-dlp chose (`401+251`), from the info's list. */
function chosen(info: Extract<ProbeResult, { kind: "video" }>): Format[] {
  const ids = (info.formatId ?? "").split("+");
  return info.formats.filter((f) => ids.includes(f.formatId));
}

/** The chosen video's codec as the master playlist names it, null for none, or why it can't be. */
function videoCodec(video: Format | undefined, quality: StreamQuality): string | null | Error {
  const vcodec = video?.vcodec ?? null;
  if (vcodec === null) return null;
  if (!isH264(vcodec)) {
    const where = quality === "audio" || quality === "best" ? "any quality" : `${quality}p`;
    return new Error(`This video has no H.264 version at ${where}.`);
  }
  return vcodec === "h264" ? H264 : vcodec;
}

/** The chosen audio: copied when it is AAC (named as it is), else encoded to AAC. */
function audioCodec(audio: Format | undefined): { copy: boolean; codec: string | null } {
  if (audio === undefined) return { copy: true, codec: null };
  const acodec = audio.acodec;
  // An audio format whose codec yt-dlp doesn't know (YouTube's live audio) is encoded, to be safe.
  if (acodec === null) return { copy: false, codec: AAC };
  if (!isAac(acodec)) return { copy: false, codec: AAC };
  return { copy: true, codec: acodec === "aac" ? AAC : acodec };
}

/** The plan for the chosen formats, or why they can't be streamed. */
function planFor(formats: Format[], quality: StreamQuality): StreamPlan | string {
  if (formats.length === 0) return "yt-dlp found nothing to stream in this video.";
  const video = formats.find((f) => hasCodec(f.vcodec));
  const vcodec = videoCodec(video, quality);
  if (vcodec instanceof Error) return vcodec.message;
  const audio = audioCodec(formats.find(carriesAudio));
  const tbr = formats.reduce((sum, f) => sum + (f.tbr ?? 0), 0);
  return {
    hasVideo: vcodec !== null,
    copyAudio: audio.copy,
    codecs: [vcodec, audio.codec].filter((c): c is string => c !== null),
    width: video?.width ?? null,
    height: video?.height ?? null,
    bandwidth: tbr > 0 ? Math.round(tbr * 1000) : GUESSED_BANDWIDTH[quality],
  };
}

/**
 * Decides a stream from its probe: a playlist or channel isn't one; a scheduled stream waits for
 * its start; a live one follows its live edge; anything else is a video on demand. Video is never
 * encoded, so a choice without H.264 is refused; audio that isn't AAC is encoded to it.
 */
export function planStream(info: ProbeResult, quality: StreamQuality): StreamOutcome {
  if (info.kind !== "video") return { kind: "not_a_stream" };
  if (info.liveStatus === "is_upcoming") {
    return {
      kind: "upcoming",
      releaseAt: info.timestamp === null ? null : new Date(info.timestamp * 1000),
    };
  }
  const plan = planFor(chosen(info), quality);
  if (typeof plan === "string") return { kind: "unsupported", message: plan };
  return { kind: "stream", mode: info.liveStatus === "is_live" ? "live" : "on_demand", plan };
}
