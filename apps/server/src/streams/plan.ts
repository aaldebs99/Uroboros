import type { StreamQuality, StreamVideoCodec } from "@uroboros/contract";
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
export function guessedBandwidth(quality: StreamQuality): number {
  if (quality === "audio") return 192_000;
  const height = quality === "best" ? Number.POSITIVE_INFINITY : Number(quality);
  if (height <= 480) return 1_500_000;
  if (height <= 720) return 3_500_000;
  return height <= 1080 ? 6_000_000 : 9_000_000;
}
/** An AAC stream's RFC 6381 string, for audio this pull encodes or a site calls just "aac". */
const AAC = "mp4a.40.2";
/** H.264 High for a site that calls its video just "h264". */
const H264 = "avc1.640028";

export const hasCodec = (codec: string | null): codec is string =>
  codec !== null && codec !== "none";
const isAac = (acodec: string) => acodec.startsWith("mp4a") || acodec === "aac";

/** The codecs a stream copies, in the order a person reads them. */
export const CODECS: readonly StreamVideoCodec[] = ["h264", "av1", "vp9"];
const CODEC_NAMES: Record<StreamVideoCodec, string> = { h264: "H.264", av1: "AV1", vp9: "VP9" };

/**
 * A codec string's codec (`avc1.4D401F`, `av01.0.13M.08…`, `vp09.00.51.08`, YouTube's plain
 * `vp9`, a site's plain `h264`), or null for one a stream doesn't copy.
 */
export function codecOf(vcodec: string): StreamVideoCodec | null {
  if (/^(avc[13]|h264)/.test(vcodec)) return "h264";
  if (vcodec.startsWith("av01")) return "av1";
  if (/^vp0?9/.test(vcodec)) return "vp9";
  return null;
}

/** A plan's video codec, from its codec strings (the probe's, or ffprobe's later); null for none. */
export function videoCodecOf(codecs: readonly string[]): StreamVideoCodec | null {
  for (const c of codecs) {
    const codec = codecOf(c);
    if (codec !== null) return codec;
  }
  return null;
}

/** The codecs a viewer's stream may copy: H.264 always, and what their browser said it decodes. */
export function allowedCodecs(said: readonly StreamVideoCodec[] | undefined): StreamVideoCodec[] {
  return CODECS.filter((c) => c === "h264" || (said ?? []).includes(c));
}

/** "H.264", "H.264 or VP9", "H.264, AV1 or VP9". */
export function namesOf(codecs: readonly StreamVideoCodec[]): string {
  const names = CODECS.filter((c) => codecs.includes(c)).map((c) => CODEC_NAMES[c]);
  const last = names.pop() ?? "";
  return names.length === 0 ? last : `${names.join(", ")} or ${last}`;
}

/**
 * YouTube's WebM VP9 is named just `vp9`, which hls.js refuses in a playlist's CODECS: a profile 0
 * 8-bit string at the level its height takes (60 fps), until the pull's ffprobe names it exactly.
 */
function vp9String(height: number | null): string {
  const levels: [number, string][] = [
    [240, "21"],
    [360, "30"],
    [480, "31"],
    [720, "40"],
    [1080, "41"],
    [1440, "50"],
    [2160, "51"],
  ];
  const level = levels.find(([h]) => (height ?? 1080) <= h)?.[1] ?? "61";
  return `vp09.00.${level}.08`;
}

/** A video codec as a master playlist names it, until the pull's ffprobe says exactly. */
export function codecString(vcodec: string, height: number | null): string {
  if (vcodec === "h264") return H264;
  return vcodec === "vp9" ? vp9String(height) : vcodec;
}

/** A format with audio: a known codec, or an audio-only format whose codec yt-dlp doesn't know. */
export const carriesAudio = (f: Format): boolean =>
  (f.acodec !== null && f.acodec !== "none") || (f.vcodec === "none" && f.acodec === null);

/** The formats yt-dlp chose (`401+251`), from the info's list. */
function chosen(info: Extract<ProbeResult, { kind: "video" }>): Format[] {
  const ids = (info.formatId ?? "").split("+");
  return info.formats.filter((f) => ids.includes(f.formatId));
}

/**
 * The chosen video's codec as the master playlist names it, null for none, or why it can't be:
 * only a codec the viewer's browser decodes is copied.
 */
function videoCodec(
  video: Format | undefined,
  quality: StreamQuality,
  allowed: readonly StreamVideoCodec[],
): string | null | Error {
  const vcodec = video?.vcodec ?? null;
  if (vcodec === null) return null;
  const codec = codecOf(vcodec);
  if (codec === null || !allowed.includes(codec)) {
    const where = quality === "audio" || quality === "best" ? "any quality" : `${quality}p`;
    return new Error(`This video has no ${namesOf(allowed)} version at ${where}.`);
  }
  return codecString(vcodec, video?.height ?? null);
}

/** The chosen audio: copied when it is AAC (named as it is), else encoded to AAC. */
export function audioCodec(audio: Format | undefined): { copy: boolean; codec: string | null } {
  if (audio === undefined) return { copy: true, codec: null };
  const acodec = audio.acodec;
  // An audio format whose codec yt-dlp doesn't know (YouTube's live audio) is encoded, to be safe.
  if (acodec === null) return { copy: false, codec: AAC };
  if (!isAac(acodec)) return { copy: false, codec: AAC };
  return { copy: true, codec: acodec === "aac" ? AAC : acodec };
}

/** The plan for the chosen formats, or why they can't be streamed. */
function planFor(
  formats: Format[],
  quality: StreamQuality,
  allowed: readonly StreamVideoCodec[],
): StreamPlan | string {
  if (formats.length === 0) return "yt-dlp found nothing to stream in this video.";
  const video = formats.find((f) => hasCodec(f.vcodec));
  const vcodec = videoCodec(video, quality, allowed);
  if (vcodec instanceof Error) return vcodec.message;
  const audio = audioCodec(formats.find(carriesAudio));
  const tbr = formats.reduce((sum, f) => sum + (f.tbr ?? 0), 0);
  return {
    hasVideo: vcodec !== null,
    copyAudio: audio.copy,
    codecs: [vcodec, audio.codec].filter((c): c is string => c !== null),
    width: video?.width ?? null,
    height: video?.height ?? null,
    bandwidth: tbr > 0 ? Math.round(tbr * 1000) : guessedBandwidth(quality),
  };
}

/**
 * Decides a stream from its probe: a playlist or channel isn't one; a scheduled stream waits for
 * its start; a live one follows its live edge; anything else is a video on demand. Video is never
 * encoded, so a choice in a codec outside `allowed` (what the viewer's browser decodes) is
 * refused; audio that isn't AAC is encoded to it.
 */
export function planStream(
  info: ProbeResult,
  quality: StreamQuality,
  allowed: readonly StreamVideoCodec[],
): StreamOutcome {
  if (info.kind !== "video") return { kind: "not_a_stream" };
  if (info.liveStatus === "is_upcoming") {
    return {
      kind: "upcoming",
      releaseAt: info.timestamp === null ? null : new Date(info.timestamp * 1000),
    };
  }
  const plan = planFor(chosen(info), quality, allowed);
  if (typeof plan === "string") return { kind: "unsupported", message: plan };
  return { kind: "stream", mode: info.liveStatus === "is_live" ? "live" : "on_demand", plan };
}
