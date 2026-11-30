import type { StreamView } from "@uroboros/contract";
import type { ReactNode } from "react";

import { StatsPanel } from "@/library/PlaybackStats";
import { PlayerSettings } from "@/library/PlayerSettings";
import type { QualityChoice } from "@/library/QualityMenu";

import { streamParts, streamPlayback } from "./streamStats";

/**
 * Whether a stream's Stats panel shows. The page keeps it rather than the player, so the panel
 * stays open while a video on demand's player reloads (a jump, a seek past its playlist).
 */
export interface StatsToggle {
  on: boolean;
  set: (on: boolean) => void;
}

/** The settings menu's Quality submenu, as `PlayerSettings` takes it. */
export interface QualityRows {
  value: string;
  options: readonly QualityChoice[];
  onChange: (value: string) => void;
}

/**
 * A stream player's settings menu, its Quality submenu where the source offers more than one (a
 * switch, docs/streams.md "Switching quality"), a Stats row and a live stream's Low latency row
 * where it applies, and its Stats panel over the picture while on: how the stream plays, then what
 * the panel reads off the player, its parts' downloads included.
 */
export function streamStats(
  view: StreamView,
  stats: StatsToggle,
  lowLatency: { on: boolean; onToggle: () => void } | null = null,
  quality: QualityRows | null = null,
): { settings: ReactNode; overlay: ReactNode } {
  return {
    settings: (
      <PlayerSettings
        quality={quality}
        stats={stats.on}
        onStats={() => {
          stats.set(!stats.on);
        }}
        lowLatency={lowLatency}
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
