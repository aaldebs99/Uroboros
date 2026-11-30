import "@videojs/react/live-video/neutral-skin.css";
// The video skin's menu rows (the settings menu's trigger and its Stats row), which the live
// skin's sheet lacks: its layout rules are the video preset's alone, so they leave this one be.
import "@videojs/react/video/neutral-skin.css";
import "@/library/player.css";

import type { StreamView } from "@uroboros/contract";
import { LiveVideoPlayer, NeutralLiveVideoSkin } from "@videojs/react/live-video";
import { LiveSettingsSlot } from "@videojs/react/live-video/settings-slot";
import { LiveTimelineSlot } from "@videojs/react/live-video/timeline-slot";
import { HlsJsVideo } from "@videojs/react/media/hlsjs-video";
import { useEffect, useRef } from "react";

import { storeVolume } from "@/lib/playerPrefs";
import { applyRememberedVolume, PLAYER_BRAND } from "@/library/playerStyle";

import { LiveTimeline } from "./LiveTimeline";
import { type StatsToggle, streamStats } from "./StreamStats";

/**
 * A live stream (docs/streams.md): Video.js's live player (the Neutral live skin, whose Live button
 * goes back to the edge), with the replay bar in its controls above the buttons (`LiveTimeline`,
 * through the skin's timeline slot), its HLS played natively on Safari and iOS or through hls.js
 * elsewhere. Starts at the live edge. hls.js rather than Video.js's own engine, which gives up on
 * its one origin for minutes after a single failed request and waits at the smallest hole in what
 * it buffered. A click on the picture doesn't pause it (the patch takes that gesture out of the
 * live skin): the play button and the keys (Space, `k`) do. Its settings menu, which the patch
 * adds to the live skin, has a Stats row, whose panel shows over the picture (`streamStats`).
 */
export function LivePlayer(p: { view: StreamView; native: boolean; stats: StatsToggle }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    applyRememberedVolume(video.current);
  }, []);
  const { settings, overlay } = streamStats(p.view, p.stats);
  return (
    <LiveVideoPlayer>
      <LiveTimelineSlot.Provider value={<LiveTimeline />}>
        <LiveSettingsSlot.Provider value={settings}>
          <NeutralLiveVideoSkin
            style={PLAYER_BRAND}
            className="uro-player overflow-hidden rounded-[0.75rem] bg-black"
            data-own-swipe=""
          >
            {overlay}
            <HlsJsVideo
              ref={video}
              source={{ src: p.view.masterUrl ?? "", preferPlayback: p.native ? "native" : "mse" }}
              aria-label={p.view.title ?? p.view.url}
              playsInline
              autoPlay
              onVolumeChange={(e) => {
                storeVolume({ volume: e.currentTarget.volume, muted: e.currentTarget.muted });
              }}
            />
          </NeutralLiveVideoSkin>
        </LiveSettingsSlot.Provider>
      </LiveTimelineSlot.Provider>
    </LiveVideoPlayer>
  );
}
