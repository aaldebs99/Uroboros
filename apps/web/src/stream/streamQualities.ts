import type { StreamQuality, StreamVideoCodec, StreamView } from "@uroboros/contract";
import { useQueries } from "@tanstack/react-query";

import { decodesSmoothly } from "./videoCodecs";

/**
 * A stream's Quality menu (docs/streams.md "Switching quality"): the heights its source offers that
 * this browser plays, tallest first, and the audio alone. Video is copied, never encoded, so a
 * height offered only in AV1 or VP9 shows where the browser decodes that smoothly there.
 */

type Other = Exclude<StreamVideoCodec, "h264">;

/** A row of the menu, and the codecs beyond H.264 a switch to it says the browser decodes there. */
export interface QualityOption {
  value: StreamQuality;
  label: string;
  videoCodecs: Other[];
}

/** The menu as a player shows it: its rows, what plays, and the switch a row asks for. */
export interface QualityMenu {
  value: StreamQuality;
  options: QualityOption[];
  /** `at`: where a video on demand plays now, on the video's timeline. */
  onSwitch: (option: QualityOption, at?: number) => void;
}

/** A frame rate a height's name says: above 30, as YouTube names 1080p60. */
const NAMED_FPS = 48;

/** What a quality is called: `1080p60`, `720p`, Audio only, or the best available. */
export function qualityLabel(quality: StreamQuality, fps: number | null = null): string {
  if (quality === "audio") return "Audio only";
  if (quality === "best") return "Best available";
  return fps !== null && fps >= NAMED_FPS ? `${quality}p${String(Math.round(fps))}` : `${quality}p`;
}

/** What a stream plays as its menu names it, the frame rate from what its source offers. */
export function playingLabel(view: Pick<StreamView, "quality" | "offers">): string {
  const offer = view.offers.video.find((o) => String(o.height) === view.quality);
  return qualityLabel(view.quality, offer?.fps ?? null);
}

/**
 * The menu's rows: each height with a codec this browser plays there (H.264 always, AV1 or VP9 as
 * `smooth` says at that height), then the audio alone where the source has it.
 */
export function qualityOptions(
  offers: StreamView["offers"],
  smooth: (codec: Other, height: number) => boolean,
): QualityOption[] {
  const video = offers.video.flatMap((o): QualityOption[] => {
    const others = o.codecs.filter((c): c is Other => c !== "h264" && smooth(c, o.height));
    if (!o.codecs.includes("h264") && others.length === 0) return [];
    const value = String(o.height);
    return [{ value, label: qualityLabel(value, o.fps), videoCodecs: others }];
  });
  return offers.audio
    ? [...video, { value: "audio", label: qualityLabel("audio"), videoCodecs: [] }]
    : video;
}

/**
 * The menu as the player's settings menu takes it (`PlayerSettings`'s Quality submenu): a row
 * picked switches to it, from `at` (where a video on demand plays) when said. Null without one.
 */
export function qualityRows(
  menu: QualityMenu | null,
  at?: () => number,
): { value: string; options: QualityOption[]; onChange: (value: string) => void } | null {
  if (menu === null) return null;
  return {
    value: menu.value,
    options: menu.options,
    onChange: (value) => {
      const option = menu.options.find((o) => o.value === value);
      if (option !== undefined) menu.onSwitch(option, at?.());
    },
  };
}

/** What the menu marks: a live switch still waiting, else what plays. */
export function currentQuality(view: Pick<StreamView, "quality" | "switching">): StreamQuality {
  return view.switching ?? view.quality;
}

/**
 * The menu's rows for what the source offers, asking this browser about each AV1 or VP9 height
 * (kept for the page's life, shared with the page's own question of whether it plays the stream).
 */
export function useQualityOptions(offers: StreamView["offers"]): QualityOption[] {
  const asks = offers.video.flatMap((o) =>
    o.codecs.flatMap((codec) => (codec === "h264" ? [] : [{ codec, height: o.height }])),
  );
  const answers = useQueries({
    queries: asks.map((a) => ({
      queryKey: ["decodes", a.codec, a.height],
      queryFn: () => decodesSmoothly(a.codec, a.height),
      staleTime: Infinity,
    })),
  });
  return qualityOptions(offers, (codec, height) => {
    const i = asks.findIndex((a) => a.codec === codec && a.height === height);
    return answers[i]?.data === true;
  });
}
