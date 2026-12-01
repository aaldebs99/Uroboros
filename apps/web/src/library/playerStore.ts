import { createPlayer } from "@videojs/react";
import { liveVideoFeatures } from "@videojs/react/live-video";
import { videoFeatures } from "@videojs/react/video";

/**
 * The player a live stream plays in (docs/streams.md): the video preset's features, so the video
 * skin's controls all apply (Speed among them), and Video.js's live feature, the one the live
 * preset adds, so the Live button and the replay bar read where live begins (`liveEdgeStart`).
 * Videos and a video on demand play in the video preset's own `VideoPlayer`.
 */
export const { Player: LiveCapablePlayer } = createPlayer({
  features: [...new Set([...videoFeatures, ...liveVideoFeatures])],
});
