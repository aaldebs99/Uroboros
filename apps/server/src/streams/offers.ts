import type { StreamQuality, StreamVideoCodec, StreamView } from "@uroboros/contract";
import type { Format } from "@uroboros/ytdlp";
import {
  audioCodec,
  carriesAudio,
  CODECS,
  codecOf,
  codecString,
  guessedBandwidth,
  hasCodec,
  namesOf,
  type StreamPlan,
  videoCodecOf,
} from "./plan.ts";

/**
 * What a stream's source offers, kept on its row from the probe's formats (docs/streams.md
 * "Switching quality"): the player's Quality menu lists it, and a switch's plan comes from it
 * without asking the site again.
 */

/** One format a switch may pick at a height, in one codec: what its plan needs, no URL. */
export interface OfferVariant {
  codec: StreamVideoCodec;
  /** As the master playlist names it, until the pull's ffprobe says exactly. */
  codecString: string;
  width: number | null;
  height: number;
  fps: number | null;
  /** Kilobits a second, as yt-dlp says. */
  tbr: number | null;
  /** A format with audio of its own (a Twitch rendition): how that is pulled. Null: video alone. */
  audio: { copy: boolean; codec: string } | null;
}

/** A height the source offers (its shorter side, as yt-dlp's `res` counts it). */
export interface OfferHeight {
  height: number;
  /** One per codec, in the order a person reads them. */
  variants: OfferVariant[];
}

export interface Offers {
  /** Tallest first. */
  video: OfferHeight[];
  /** Whether the source has audio alone. */
  audio: boolean;
}

export const NO_OFFERS: Offers = { video: [], audio: false };

/** Where a switch's codec order starts: yt-dlp's own at one height. */
const SWITCH_ORDER: readonly StreamVideoCodec[] = ["av1", "vp9", "h264"];

/** A format's height as yt-dlp's `res` counts it: the shorter side. */
const resOf = (width: number | null, height: number): number =>
  width === null ? height : Math.min(width, height);

/** A video format a stream may copy: SDR, a known height, a codec it copies, no DRM. */
function variantOf(f: Format, live: boolean): OfferVariant | null {
  if (!hasCodec(f.vcodec) || f.height === null || f.hasDrm) return null;
  if (f.dynamicRange !== null && f.dynamicRange !== "SDR") return null;
  const codec = codecOf(f.vcodec);
  if (codec === null || (live && codec !== "h264")) return null;
  const audio = hasCodec(f.acodec) ? audioCodec(f) : null;
  return {
    codec,
    codecString: codecString(f.vcodec, f.height),
    width: f.width,
    height: f.height,
    fps: f.fps,
    tbr: f.tbr,
    audio: audio === null || audio.codec === null ? null : { copy: audio.copy, codec: audio.codec },
  };
}

/** Whether `a` beats `b` at one height and codec: the higher frame rate, then the higher rate. */
const beats = (a: OfferVariant, b: OfferVariant): boolean =>
  (a.fps ?? 0) !== (b.fps ?? 0) ? (a.fps ?? 0) > (b.fps ?? 0) : (a.tbr ?? 0) > (b.tbr ?? 0);

/**
 * What the probe's formats offer: each height's best variant in each codec a stream copies (a
 * live stream's H.264 alone: it is shared whatever its viewers' browsers decode), tallest first,
 * and whether there is audio alone.
 */
export function offersOf(formats: readonly Format[], mode: "live" | "on_demand"): Offers {
  const byHeight = new Map<number, Map<StreamVideoCodec, OfferVariant>>();
  for (const f of formats) {
    const v = variantOf(f, mode === "live");
    if (v === null) continue;
    const res = resOf(v.width, v.height);
    const codecs = byHeight.get(res) ?? new Map<StreamVideoCodec, OfferVariant>();
    const held = codecs.get(v.codec);
    if (held === undefined || beats(v, held)) codecs.set(v.codec, v);
    byHeight.set(res, codecs);
  }
  const video = [...byHeight.entries()]
    .sort(([a], [b]) => b - a)
    .map(([height, codecs]) => ({
      height,
      variants: CODECS.flatMap((c) => codecs.get(c) ?? []),
    }));
  return { video, audio: formats.some((f) => f.vcodec === "none" && carriesAudio(f)) };
}

/** What the view says the source offers: each height's highest frame rate and its codecs. */
export function publicOffers(o: Offers): StreamView["offers"] {
  return {
    video: o.video.map((h) => {
      const rates = h.variants.flatMap((v) => (v.fps === null ? [] : [v.fps]));
      return {
        height: h.height,
        fps: rates.length === 0 ? null : Math.max(...rates),
        codecs: h.variants.map((v) => v.codec),
      };
    }),
    audio: o.audio,
  };
}

/** The stream's audio as its plan says it: copied or encoded, and named. */
function audioOf(plan: StreamPlan): { copy: boolean; codec: string | null } {
  const codec = plan.codecs.find((c) => videoCodecOf([c]) === null) ?? null;
  return { copy: plan.copyAudio, codec };
}

/**
 * The plan of a switch to `quality`: at a height, the variant in AV1, then VP9, then H.264 of what
 * the browser decodes there (`allowed`), with its own audio or else the stream's; the audio
 * alone. Why it can't be, otherwise.
 */
export function planForSwitch(
  offers: Offers,
  quality: StreamQuality,
  allowed: readonly StreamVideoCodec[],
  current: StreamPlan,
): StreamPlan | string {
  const kept = audioOf(current);
  if (quality === "audio") {
    if (!offers.audio) return "This stream has no audio alone.";
    return {
      hasVideo: false,
      copyAudio: kept.copy,
      codecs: kept.codec === null ? [] : [kept.codec],
      width: null,
      height: null,
      bandwidth: guessedBandwidth("audio"),
    };
  }
  const at = offers.video.find((o) => String(o.height) === quality);
  if (at === undefined) return `This stream has no ${quality}p version.`;
  const variant = SWITCH_ORDER.filter((c) => allowed.includes(c))
    .map((c) => at.variants.find((v) => v.codec === c))
    .find((v) => v !== undefined);
  if (variant === undefined) {
    return `This stream has no ${namesOf(allowed)} version at ${quality}p.`;
  }
  const audio = variant.audio ?? kept;
  return {
    hasVideo: true,
    copyAudio: audio.copy,
    codecs: [variant.codecString, audio.codec].filter((c): c is string => c !== null),
    width: variant.width,
    height: variant.height,
    bandwidth:
      variant.tbr !== null && variant.tbr > 0
        ? Math.round(variant.tbr * 1000)
        : guessedBandwidth(quality),
  };
}

/**
 * What a stream plays, as a quality: the audio alone, its height (the shorter side), or the best
 * available where its format has none. A live stream's key, so viewers at one height share a pull.
 */
export function resolvedQuality(asked: StreamQuality, plan: StreamPlan): StreamQuality {
  if (asked === "audio" || !plan.hasVideo) return "audio";
  if (plan.height === null) return "best";
  return String(resOf(plan.width, plan.height));
}
