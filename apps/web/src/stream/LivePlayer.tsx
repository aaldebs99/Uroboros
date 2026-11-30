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
import { useEffect, useRef, useState } from "react";

import { readLowLatency, storeLowLatency, storeVolume } from "@/lib/playerPrefs";
import { applyRememberedVolume, PLAYER_BRAND } from "@/library/playerStyle";

import { LiveTimeline } from "./LiveTimeline";
import { type StatsToggle, streamStats } from "./StreamStats";

/**
 * hls.js at low latency catches up when a little behind its target (up to 1.5×, as hls.js eases
 * it): it never slows down, and each stall would otherwise leave it a little further behind.
 * Module constants, so the engine isn't rebuilt on every render (Video.js compares them).
 */
const LOW_LATENCY_HLS = { maxLiveSyncPlaybackRate: 1.5 };
const NORMAL_HLS = {};

/**
 * What a live stream's player loads (docs/streams.md "Low latency"): its low-latency playlist
 * (`?latency=low`, its pieces listed as they come and a request held until the next) while the
 * viewer keeps it on, else the normal one. Apple's own player (Safari, iOS) keeps the normal one:
 * it is untried at low latency, which it wants over HTTP/2.
 */
export function liveSource(masterUrl: string, o: { native: boolean; low: boolean }) {
  const low = o.low && !o.native;
  return {
    src: low ? `${masterUrl}?latency=low` : masterUrl,
    preferPlayback: o.native ? ("native" as const) : ("mse" as const),
    engine: { hlsJs: low ? LOW_LATENCY_HLS : NORMAL_HLS },
  };
}

/**
 * A live stream (docs/streams.md): Video.js's live player (the Neutral live skin, whose Live button
 * goes back to the edge), with the replay bar in its controls above the buttons (`LiveTimeline`,
 * through the skin's timeline slot), its HLS played natively on Safari and iOS or through hls.js
 * elsewhere. Starts at the live edge. hls.js rather than Video.js's own engine, which gives up on
 * its one origin for minutes after a single failed request and waits at the smallest hole in what
 * it buffered. A click on the picture doesn't pause it (the patch takes that gesture out of the
 * live skin): the play button and the keys (Space, `k`) do. Its settings menu, which the patch
 * adds to the live skin, has a Stats row, whose panel shows over the picture (`streamStats`), and
 * a Low latency row (on unless turned off, remembered on this browser), which loads the other
 * playlist at that delay.
 */
export function LivePlayer(p: { view: StreamView; native: boolean; stats: StatsToggle }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    applyRememberedVolume(video.current);
  }, []);
  const [low, setLow] = useState(readLowLatency);
  const lowLatency = p.native
    ? null
    : {
        on: low,
        onToggle: () => {
          storeLowLatency(!low);
          setLow(!low);
        },
      };
  const { settings, overlay } = streamStats(p.view, p.stats, lowLatency);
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
              source={liveSource(p.view.masterUrl ?? "", { native: p.native, low })}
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
