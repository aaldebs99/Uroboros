import { MINI_CORNERS, type MiniCorner } from "@/playback/miniCorner";

/** The player's volume and mute, remembered in this browser across videos and visits. */
export interface VolumePref {
  /** 0 to 1, as `HTMLMediaElement.volume`. */
  volume: number;
  muted: boolean;
}

export const VOLUME_KEY = "uroboros-player-volume";

function isVolumePref(value: unknown): value is VolumePref {
  if (typeof value !== "object" || value === null) return false;
  const { volume, muted } = value as Record<string, unknown>;
  return typeof volume === "number" && volume >= 0 && volume <= 1 && typeof muted === "boolean";
}

/** The saved volume, or `null` when there is none, it is junk, or storage is unavailable. */
export function readVolume(): VolumePref | null {
  try {
    const raw = localStorage.getItem(VOLUME_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return isVolumePref(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function storeVolume(pref: VolumePref): void {
  try {
    localStorage.setItem(VOLUME_KEY, JSON.stringify(pref));
  } catch {
    // Private windows and blocked storage: the volume just won't outlive the page.
  }
}

/** The language of the subtitles the viewer last turned on; absent while they are off (the default). */
export const SUBTITLES_KEY = "uroboros-player-subtitles";

/** The saved subtitle language, or `null` for off: nothing saved, or storage is unavailable. */
export function readSubtitleLang(): string | null {
  try {
    return localStorage.getItem(SUBTITLES_KEY);
  } catch {
    return null;
  }
}

/** Saves the language now showing, or `null` when the viewer turned subtitles off. */
export function storeSubtitleLang(lang: string | null): void {
  try {
    if (lang === null) localStorage.removeItem(SUBTITLES_KEY);
    else localStorage.setItem(SUBTITLES_KEY, lang);
  } catch {
    // As with the volume: the choice just won't outlive the page.
  }
}

/** Live streams at low latency (docs/streams.md "Low latency"): saved only when turned off. */
export const LOW_LATENCY_KEY = "uroboros-live-low-latency";

/** Whether live streams play at low latency here: on unless the viewer turned it off. */
export function readLowLatency(): boolean {
  try {
    return localStorage.getItem(LOW_LATENCY_KEY) !== "off";
  } catch {
    return true;
  }
}

export function storeLowLatency(on: boolean): void {
  try {
    if (on) localStorage.removeItem(LOW_LATENCY_KEY);
    else localStorage.setItem(LOW_LATENCY_KEY, "off");
  } catch {
    // As with the volume: the choice just won't outlive the page.
  }
}

/** The mini player's width from `md` up, in rem (docs/library.md "Mini player"). */
export const MINI_WIDTH_KEY = "uroboros-mini-player-width";
export const MINI_WIDTH = { min: 16, normal: 22, max: 60 } as const;

/** The width it was last dragged to here; the normal one when none is saved, or it is junk. */
export function readMiniWidth(): number {
  try {
    const saved = Number(localStorage.getItem(MINI_WIDTH_KEY));
    return saved >= MINI_WIDTH.min && saved <= MINI_WIDTH.max ? saved : MINI_WIDTH.normal;
  } catch {
    return MINI_WIDTH.normal;
  }
}

export function storeMiniWidth(rem: number): void {
  try {
    localStorage.setItem(MINI_WIDTH_KEY, String(rem));
  } catch {
    // As with the volume: the size just won't outlive the page.
  }
}

/** The corner the mini player was dragged to from `md` up (docs/library.md "Mini player"). */
export const MINI_CORNER_KEY = "uroboros-mini-player-corner";

/** That corner; the bottom right one when none is saved, or it is junk. */
export function readMiniCorner(): MiniCorner {
  try {
    const saved = localStorage.getItem(MINI_CORNER_KEY);
    return MINI_CORNERS.find((corner) => corner === saved) ?? "bottom-right";
  } catch {
    return "bottom-right";
  }
}

export function storeMiniCorner(corner: MiniCorner): void {
  try {
    localStorage.setItem(MINI_CORNER_KEY, corner);
  } catch {
    // As with the volume: the place just won't outlive the page.
  }
}
