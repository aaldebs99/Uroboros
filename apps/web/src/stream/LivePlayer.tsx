import "@videojs/react/live-video/neutral-skin.css";
import "@/library/player.css";

import { LiveVideoPlayer, NeutralLiveVideoSkin } from "@videojs/react/live-video";
import { LiveTimelineSlot } from "@videojs/react/live-video/timeline-slot";
import { HlsJsVideo } from "@videojs/react/media/hlsjs-video";
import { useEffect, useRef } from "react";

import { storeVolume } from "@/lib/playerPrefs";
import { applyRememberedVolume, PLAYER_BRAND } from "@/library/playerStyle";

import { LiveTimeline } from "./LiveTimeline";

/**
 * A live stream (docs/streams.md): Video.js's live player (the Neutral live skin, whose Live button
 * goes back to the edge), with the replay bar in its controls above the buttons (`LiveTimeline`,
 * through the skin's timeline slot), its HLS played natively on Safari and iOS or through hls.js
 * elsewhere. Starts at the live edge. hls.js rather than Video.js's own engine, which gives up on
 * its one origin for minutes after a single failed request and waits at the smallest hole in what
 * it buffered.
 */
export function LivePlayer(p: { src: string; title: string; native: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    applyRememberedVolume(video.current);
  }, []);
  return (
    <LiveVideoPlayer>
      <LiveTimelineSlot.Provider value={<LiveTimeline />}>
        <NeutralLiveVideoSkin
          style={PLAYER_BRAND}
          className="uro-player overflow-hidden rounded-[0.75rem] bg-black"
          data-own-swipe=""
        >
          <HlsJsVideo
            ref={video}
            source={{ src: p.src, preferPlayback: p.native ? "native" : "mse" }}
            aria-label={p.title}
            playsInline
            autoPlay
            onVolumeChange={(e) => {
              storeVolume({ volume: e.currentTarget.volume, muted: e.currentTarget.muted });
            }}
          />
        </NeutralLiveVideoSkin>
      </LiveTimelineSlot.Provider>
    </LiveVideoPlayer>
  );
}
