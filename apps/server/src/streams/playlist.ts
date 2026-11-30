/** A stream's HLS media playlists (docs/streams.md): only parts already stored, so none waits. */

/**
 * A low-latency playlist's part target, in seconds: a live pull's fragments last under 0.9 s
 * (packages/ytdlp's `pullFfmpegArgs`), each a piece listed as it comes.
 */
export const PART_TARGET = 1;
/** How far behind its newest piece a player plays a low-latency playlist: three part targets. */
export const PART_HOLD_BACK = 3 * PART_TARGET;

/** A stored part, as a playlist lists it. */
export interface ListedSegment {
  n: number;
  duration: number;
}

/** A live part's piece, as a low-latency playlist lists it (EXT-X-PART). */
export interface ListedPiece {
  n: number;
  p: number;
  duration: number;
  /** Starts on a keyframe: a player can start decoding there. */
  independent: boolean;
}

/** What a low-latency playlist adds: pieces of its last parts and of the one being filled. */
export interface LowLatency {
  pieces: readonly ListedPiece[];
  pieceUrl: (n: number, p: number) => string;
}

export interface StreamPlaylistOptions {
  /** The parts to list, in order, every one under the same init. */
  segments: readonly ListedSegment[];
  /** The target duration so far, whole seconds: never lowered as long parts leave a window. */
  targetSeconds: number;
  /** Whether the source has ended: no part follows the last. */
  ended: boolean;
  initUrl: string;
  segmentUrl: (n: number) => string;
}

function playlist(o: StreamPlaylistOptions, type: readonly string[], low?: LowLatency): string {
  const longest = Math.max(0, ...o.segments.map((s) => s.duration));
  const target = Math.max(1, o.targetSeconds, Math.ceil(longest - 0.001));
  const pieces = (n: number) =>
    (low?.pieces ?? [])
      .filter((x) => x.n === n)
      .map(
        (x) =>
          `#EXT-X-PART:DURATION=${x.duration.toFixed(6)},URI="${low?.pieceUrl(x.n, x.p) ?? ""}"${x.independent ? ",INDEPENDENT=YES" : ""}`,
      );
  const filling = (o.segments.at(-1)?.n ?? -1) + 1;
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    `#EXT-X-TARGETDURATION:${String(target)}`,
    ...(low === undefined
      ? []
      : [
          `#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=${PART_HOLD_BACK.toFixed(3)}`,
          `#EXT-X-PART-INF:PART-TARGET=${PART_TARGET.toFixed(3)}`,
        ]),
    ...type,
    `#EXT-X-MEDIA-SEQUENCE:${String(o.segments[0]?.n ?? 0)}`,
    "#EXT-X-INDEPENDENT-SEGMENTS",
    `#EXT-X-MAP:URI="${o.initUrl}"`,
    ...o.segments.flatMap((s) => [
      ...pieces(s.n),
      `#EXTINF:${s.duration.toFixed(6)},`,
      o.segmentUrl(s.n),
    ]),
    ...(o.ended ? ["#EXT-X-ENDLIST"] : pieces(filling)),
    "",
  ].join("\n");
}

/**
 * A live stream's replay window: no playlist type, so players follow its live edge, and the
 * media sequence moves on as the oldest parts are dropped. It ends once the broadcast has. At low
 * latency (`low`) it lists its last parts' pieces before each and the pieces of the part being
 * filled after the last, as they come, and lets a player hold its request until the next is
 * stored (`CAN-BLOCK-RELOAD`): played `PART_HOLD_BACK` behind the newest, seconds from the source
 * rather than three parts.
 */
export function livePlaylist(o: StreamPlaylistOptions, low?: LowLatency): string {
  return playlist(o, [], low);
}

/**
 * A video on demand's current period: an EVENT playlist that grows until the pull ends, played
 * from `startS` seconds past its first part (`EXT-X-START`): a jump's spot, past the keyframe its
 * first part starts on, else that part's start. Without it hls.js takes a playlist with no end for
 * live, and starts near its newest part.
 */
export function eventPlaylist(o: StreamPlaylistOptions, startS: number): string {
  return playlist(o, [
    "#EXT-X-PLAYLIST-TYPE:EVENT",
    `#EXT-X-START:TIME-OFFSET=${startS.toFixed(6)},PRECISE=YES`,
  ]);
}
