/** A stream's HLS media playlists (docs/streams.md): only parts already stored, so none waits. */

/** A stored part, as a playlist lists it. */
export interface ListedSegment {
  n: number;
  duration: number;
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

function playlist(o: StreamPlaylistOptions, type: readonly string[]): string {
  const longest = Math.max(0, ...o.segments.map((s) => s.duration));
  const target = Math.max(1, o.targetSeconds, Math.ceil(longest - 0.001));
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    `#EXT-X-TARGETDURATION:${String(target)}`,
    ...type,
    `#EXT-X-MEDIA-SEQUENCE:${String(o.segments[0]?.n ?? 0)}`,
    "#EXT-X-INDEPENDENT-SEGMENTS",
    `#EXT-X-MAP:URI="${o.initUrl}"`,
    ...o.segments.flatMap((s) => [`#EXTINF:${s.duration.toFixed(6)},`, o.segmentUrl(s.n)]),
    ...(o.ended ? ["#EXT-X-ENDLIST"] : []),
    "",
  ].join("\n");
}

/**
 * A live stream's replay window: no playlist type, so players follow its live edge, and the
 * media sequence moves on as the oldest parts are dropped. It ends once the broadcast has.
 */
export function livePlaylist(o: StreamPlaylistOptions): string {
  return playlist(o, []);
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
