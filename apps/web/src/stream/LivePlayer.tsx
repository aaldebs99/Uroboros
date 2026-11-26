import "@videojs/react/live-video/neutral-skin.css";
import "@/library/player.css";

import { LiveVideoPlayer, NeutralLiveVideoSkin } from "@videojs/react/live-video";
import { HlsJsVideo } from "@videojs/react/media/hlsjs-video";
import { useEffect, useRef } from "react";

import { storeVolume } from "@/lib/playerPrefs";
import { applyRememberedVolume, PLAYER_BRAND } from "@/library/playerStyle";

import { DvrSlider } from "./DvrSlider";

/**
 * A live stream (docs/streams.md): Video.js's live player (the Neutral live skin, whose Live button
 * goes back to the edge), its HLS played natively on Safari and iOS or through hls.js elsewhere,
 * with the replay slider under it. Starts at the live edge. hls.js rather than Video.js's own
 * engine, which gives up on its one origin for minutes after a single failed request and waits at
 * the smallest hole in what it buffered.
 */
export function LivePlayer(p: { src: string; title: string; native: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    applyRememberedVolume(video.current);
  }, []);
  return (
    <div className="grid gap-3">
      <LiveVideoPlayer>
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
      </LiveVideoPlayer>
      <DvrSlider
        video={video}
        onSeek={(at) => {
          if (video.current !== null) video.current.currentTime = at;
        }}
      />
    </div>
  );
}
