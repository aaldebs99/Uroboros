import type { CSSProperties } from "react";

import { readVolume } from "@/lib/playerPrefs";

/**
 * What every player in the app shares (the library's, a stream's): the design system's tokens on
 * the skin's styling hooks (docs: "Customize skins"), and the volume remembered in this browser.
 */
export const PLAYER_BRAND = {
  "--media-accent-color": "var(--primary)",
  "--media-accent-text-color": "var(--primary-foreground)",
  "--media-border-radius": "0.75rem",
  // The skin sizes its controls, icons and text from this unit (16 pixels by default); in rem they
  // follow the UI's scale like everything else.
  "--media-scale-unit": "1rem",
  "--media-font-family": "inherit",
  "--media-object-fit": "contain",
  "--media-controls-before-start": "visible",
  aspectRatio: "16 / 9",
  width: "100%",
} as CSSProperties;

/** Gives a player's own video element the volume remembered in this browser, before it plays. */
export function applyRememberedVolume(v: HTMLVideoElement | null): void {
  const saved = readVolume();
  if (v === null || saved === null) return;
  v.volume = saved.volume;
  v.muted = saved.muted;
}
