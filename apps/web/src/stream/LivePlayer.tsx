// The video skin's menu rows (the settings menu's trigger and its Stats row), which the live
// skin's sheet lacks: its layout rules are the video preset's alone, so they leave this one be.
// It comes first: both sheets size every button square, and the live skin widens its Live button
// at the same weight, so the later sheet wins and the live skin's must be the later one.
import "@videojs/react/video/neutral-skin.css";
import "@videojs/react/live-video/neutral-skin.css";
import "@/library/player.css";

import type { StreamView } from "@uroboros/contract";
import { LiveVideoPlayer, NeutralLiveVideoSkin } from "@videojs/react/live-video";
import { LiveSettingsSlot } from "@videojs/react/live-video/settings-slot";
import { LiveTimelineSlot } from "@videojs/react/live-video/timeline-slot";
import { HlsJsVideo } from "@videojs/react/media/hlsjs-video";
import { useEffect, useRef, useState } from "react";

import { readLowLatency, storeLowLatency, storeVolume } from "@/lib/playerPrefs";
import { applyRememberedVolume, PLAYER_BRAND } from "@/library/playerStyle";

import { LiveHotkeys } from "./LiveHotkeys";
import { LiveRefill } from "./liveRefill";
import { LiveTimeline } from "./LiveTimeline";
import { type QualityMenu, qualityRows } from "./streamQualities";
import { type StatsToggle, streamStats } from "./StreamStats";

/**
 * What a live stream's player loads (docs/streams.md "Low latency"): its low-latency playlist
 * (`?latency=low`, its pieces listed as they come and a request held until the next) while the
 * viewer keeps it on, else the normal one. Apple's own player (Safari, iOS) keeps the normal one:
 * it is untried at low latency, which it wants over HTTP/2. hls.js doesn't speed up to catch up
 * (its default): it takes a playlist's age for the edge moving on, though a source's segments
 * come whole, so it would speed up just before the next arrives, when the least is buffered.
 */
export function liveSource(masterUrl: string, o: { native: boolean; low: boolean }) {
  const low = o.low && !o.native;
  return {
    src: low ? `${masterUrl}?latency=low` : masterUrl,
    preferPlayback: o.native ? ("native" as const) : ("mse" as const),
  };
}

/**
 * A live stream (docs/streams.md): Video.js's live player (the Neutral live skin, whose Live button
 * goes back to the edge), with the replay bar in its controls above the buttons (`LiveTimeline`,
 * through the skin's timeline slot), its HLS played natively on Safari and iOS or through hls.js
 * elsewhere. Starts at the live edge. hls.js rather than Video.js's own engine, which gives up on
 * its one origin for minutes after a single failed request and waits at the smallest hole in what
 * it buffered. A click on the picture doesn't pause it (the patch takes that gesture out of the
 * live skin): the play button and the keys (Space, `k`) do. `j`/`l` and the arrows seek within the
 * replay window, a seek within a second of live going live, and every key works page-wide
 * (`LiveHotkeys`). Its settings menu, which the patch
 * adds to the live skin, has a Stats row, whose panel shows over the picture (`streamStats`), and
 * a Low latency row (on unless turned off, remembered on this browser), which loads the other
 * playlist at that delay; at low latency a stream that runs dry waits for a few seconds to be
 * buffered, and one making no progress is reloaded (`LiveRefill`). Its Quality submenu, where the
 * source offers more than one, moves the view to the pull at another height: the player loads
 * again on that pull (`streamId`) once it has a part, at its live edge. Either reload swaps the
 * video element alone (its key), inside the same player and container, so fullscreen (which is the
 * container's), an open menu and the Stats panel all stay as they were.
 */
export function LivePlayer(p: {
  view: StreamView;
  native: boolean;
  stats: StatsToggle;
  quality: QualityMenu | null;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [low, setLow] = useState(readLowLatency);
  // Bumped to reload the player when a low-latency stream makes no progress at all.
  const [reloads, setReloads] = useState(0);
  const pull = p.view.streamId ?? "";
  useEffect(() => {
    applyRememberedVolume(video.current);
  }, [reloads, pull]);
  useEffect(() => {
    const media = video.current;
    if (media === null || !low || p.native) return;
    return new LiveRefill(media, () => {
      setReloads((n) => n + 1);
    }).start();
  }, [low, p.native, reloads, pull]);
  const lowLatency = p.native
    ? null
    : {
        on: low,
        onToggle: () => {
          storeLowLatency(!low);
          setLow(!low);
        },
      };
  const { settings, overlay } = streamStats(p.view, p.stats, lowLatency, qualityRows(p.quality));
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
            <LiveHotkeys />
            <HlsJsVideo
              key={`${pull}:${String(reloads)}`}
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
