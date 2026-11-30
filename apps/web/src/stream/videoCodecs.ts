import type { StreamQuality, StreamVideoCodec } from "@uroboros/contract";

import { hasNativeHls } from "@/library/playable";

/**
 * What this browser decodes smoothly of the codecs a stream copies (docs/streams.md "Starting"):
 * every browser plays H.264, which YouTube has only up to 1080p; its 1440p and 4K are AV1 or VP9.
 */

type Other = Exclude<StreamVideoCodec, "h264">;

/** The heights asked about, each with a codec string and bitrate like YouTube's at 60 fps. */
const HEIGHTS = [480, 720, 1080, 1440, 2160] as const;
type Height = (typeof HEIGHTS)[number];
const PROBES: Record<Other, Record<Height, { codecs: string; bitrate: number }>> = {
  av1: {
    480: { codecs: "av01.0.05M.08", bitrate: 800_000 },
    720: { codecs: "av01.0.08M.08", bitrate: 1_500_000 },
    1080: { codecs: "av01.0.09M.08", bitrate: 3_000_000 },
    1440: { codecs: "av01.0.12M.08", bitrate: 6_000_000 },
    2160: { codecs: "av01.0.13M.08", bitrate: 12_000_000 },
  },
  vp9: {
    480: { codecs: "vp09.00.31.08", bitrate: 1_200_000 },
    720: { codecs: "vp09.00.40.08", bitrate: 2_500_000 },
    1080: { codecs: "vp09.00.41.08", bitrate: 4_500_000 },
    1440: { codecs: "vp09.00.50.08", bitrate: 10_000_000 },
    2160: { codecs: "vp09.00.51.08", bitrate: 25_000_000 },
  },
};

/** The tallest video a quality takes (the best available reaches 4K); null for audio alone. */
function topOf(quality: StreamQuality): number | null {
  if (quality === "audio") return null;
  return quality === "best" ? 2160 : Number(quality);
}

/**
 * Whether this browser decodes `codec` smoothly at `height` (60 fps), as MediaCapabilities says
 * for MSE, which hls.js plays through. H.264 always. Apple's own HLS player (Safari, iPhones)
 * isn't MSE and is untried with AV1 and VP9: H.264 alone there, as where the browser can't be
 * asked or fails to answer.
 */
export async function decodesSmoothly(codec: StreamVideoCodec, height: number): Promise<boolean> {
  if (codec === "h264") return true;
  // Some browsers (and jsdom) have none, whatever the DOM's types say.
  if (!("mediaCapabilities" in navigator) || hasNativeHls()) return false;
  const asked = HEIGHTS.find((h) => h >= height) ?? 2160;
  const { codecs, bitrate } = PROBES[codec][asked];
  try {
    const info = await navigator.mediaCapabilities.decodingInfo({
      type: "media-source",
      video: {
        contentType: `video/mp4; codecs="${codecs}"`,
        width: Math.round((asked * 16) / 9),
        height: asked,
        bitrate,
        framerate: 60,
      },
    });
    return info.supported && info.smooth;
  } catch {
    return false;
  }
}

/**
 * The codecs beyond H.264 this browser decodes smoothly at the quality's tallest height: a stream
 * starting at the best available asks at 2160p, a switch at the height it goes to.
 */
export async function smoothVideoCodecs(quality: StreamQuality): Promise<StreamVideoCodec[]> {
  const height = topOf(quality);
  if (height === null) return [];
  const others: Other[] = ["av1", "vp9"];
  const smooth = await Promise.all(others.map((c) => decodesSmoothly(c, height)));
  return others.filter((_, i) => smooth[i] === true);
}
