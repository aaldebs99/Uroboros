import type { StreamView } from "@uroboros/contract";
import type { ReactNode } from "react";

import { StatsPanel } from "@/library/PlaybackStats";
import { PlayerSettings } from "@/library/PlayerSettings";

import { streamParts, streamPlayback } from "./streamStats";

/**
 * Whether a stream's Stats panel shows. The page keeps it rather than the player, so the panel
 * stays open while a video on demand's player reloads (a jump, a seek past its playlist).
 */
export interface StatsToggle {
  on: boolean;
  set: (on: boolean) => void;
}

/**
 * A stream player's settings menu, a Stats row alone (a stream has one rendition, so no Quality),
 * and its Stats panel over the picture while on: how the stream plays, then what the panel reads
 * off the player, its parts' downloads included.
 */
export function streamStats(
  view: StreamView,
  stats: StatsToggle,
): { settings: ReactNode; overlay: ReactNode } {
  return {
    settings: (
      <PlayerSettings
        quality={null}
        stats={stats.on}
        onStats={() => {
          stats.set(!stats.on);
        }}
      />
    ),
    overlay: stats.on ? (
      <StatsPanel
        playback={streamPlayback(view)}
        source={null}
        output={null}
        segments={streamParts(view.masterUrl)}
        onClose={() => {
          stats.set(false);
        }}
      />
    ) : null,
  };
}
