import { Menu } from "@videojs/react";
import { Activity, Zap } from "lucide-react";

import { QualityMenu, type QualityChoice } from "./QualityMenu";

/**
 * What the watch player's settings menu adds, through the skin's settings slot
 * (patches/@videojs__react.patch): the Quality submenu when the video offers more than one, and a
 * Stats row that turns the Stats panel (PlaybackStats) on and off, saying which it is. A live
 * stream's adds a Low latency row the same way (docs/streams.md "Low latency"). All wear the skin's
 * menu classes, so they look like its own rows.
 */
export function PlayerSettings({
  quality,
  stats,
  onStats,
  lowLatency,
}: {
  quality: {
    value: string;
    options: readonly QualityChoice[];
    onChange: (v: string) => void;
  } | null;
  stats: boolean;
  onStats: () => void;
  /** A live stream's low latency: every player of one, hls.js and Apple's own alike. */
  lowLatency?: { on: boolean; onToggle: () => void } | null;
}) {
  return (
    <>
      {quality === null ? null : <QualityMenu {...quality} />}
      <Menu.Item className="media-menu-trigger-item" onSelect={onStats}>
        <Activity className="media-menu-trigger-item-icon" aria-hidden />
        Stats
        <span className="media-menu-hint">
          <span className="media-menu-hint-label">{stats ? "On" : "Off"}</span>
        </span>
      </Menu.Item>
      {lowLatency === undefined || lowLatency === null ? null : (
        <Menu.Item className="media-menu-trigger-item" onSelect={lowLatency.onToggle}>
          <Zap className="media-menu-trigger-item-icon" aria-hidden />
          Low latency
          <span className="media-menu-hint">
            <span className="media-menu-hint-label">{lowLatency.on ? "On" : "Off"}</span>
          </span>
        </Menu.Item>
      )}
    </>
  );
}
