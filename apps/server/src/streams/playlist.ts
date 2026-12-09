/** A stream's HLS media playlists (docs/streams.md): only parts already stored, so none waits. */

/**
 * A low-latency playlist's part target, in seconds: a live pull's fragments last under 0.9 s
 * (packages/ytdlp's `pullFfmpegArgs`), each a piece listed as it comes.
 */
export const PART_TARGET = 1;
/**
 * The least share of the part target a piece may last but on a keyframe or last in its part
 * (draft-pantos-hls-rfc8216bis 4.4.4.9), which Apple's player holds a playlist to.
 */
export const SHORTEST_PIECE = 0.85;

/**
 * Whether a live piece ends its part: one shorter than `SHORTEST_PIECE` of the part target that
 * starts on no keyframe, which the pull makes its part's last (`GrowingSegmenter`'s `pieceTarget`).
 */
export function endsItsPart(piece: { duration: number; independent: boolean }): boolean {
  return !piece.independent && piece.duration < SHORTEST_PIECE * PART_TARGET;
}

/** How long a held low-latency playlist request waits for the piece it asks for: three targets. */
export const PART_HOLD_BACK = 3 * PART_TARGET;
/**
 * The least hold-back Apple's player takes (its HLS authoring spec, 14.3): three part targets. Others
 * take the two HLS requires.
 */
export const APPLE_MIN_HOLD_BACK = 3 * PART_TARGET;
/** How far behind its newest piece a player plays before the pieces' bursts say, and at most. */
const DEFAULT_HOLD_BACK = 3;
export const MAX_HOLD_BACK = 12;
/**
 * Apple's player's hold-back before the bursts say: it keeps the one its playback began with
 * (`holdBack` in the master's media URL) and has no refill to wait with, so enough for a source of
 * 5 s segments (YouTube's at normal latency).
 */
export const APPLE_UNKNOWN_HOLD_BACK = 6;
/** Pieces stored this close together came at once: one of the source's segments. */
const BURST_GAP = 0.25;

/**
 * How far behind its newest piece a low-latency playlist is played (PART-HOLD-BACK), from when its
 * last pieces were stored: the source's segments come whole (Twitch's every 2 s, each about three
 * pieces at once), so a player closer than the spacing between those bursts runs dry before the
 * next. That spacing (the 80th percentile, so one late burst doesn't move it) and a part target:
 * 3 s on Twitch, 2 s for a source of 1 s segments. A late burst can still run a player dry; the
 * page then waits for a few seconds to be buffered before it goes on (`LiveRefill`). In quarter
 * seconds; never under `minimum` (the two part targets HLS requires, or Apple's three), and
 * `unknown` (3 s) until there are bursts to say.
 */
export function holdBackFor(
  storedAt: readonly Date[],
  {
    minimum = 2 * PART_TARGET,
    unknown = DEFAULT_HOLD_BACK,
  }: { minimum?: number; unknown?: number } = {},
): number {
  const times = storedAt.map((d) => d.getTime() / 1000).sort((a, b) => a - b);
  const starts = times.filter((t, i) => i === 0 || t - (times[i - 1] ?? t) > BURST_GAP);
  const spacings = starts.slice(1).map((t, i) => t - (starts[i] ?? t));
  if (spacings.length < 2) return Math.max(minimum, unknown);
  const sorted = [...spacings].sort((a, b) => a - b);
  const typical = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.8))] ?? 0;
  const raw = Math.max(minimum, typical + PART_TARGET);
  return Math.min(MAX_HOLD_BACK, Math.round(raw * 4) / 4);
}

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
  /** How far behind its newest piece it is played, in seconds (`holdBackFor`). */
  holdBack: number;
  /**
   * The piece expected next (EXT-X-PRELOAD-HINT), which Apple's player asks for ahead and the
   * server holds until it is stored; none where this playlist can't name it.
   */
  preloadHint?: { n: number; p: number } | null;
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
  /** When each part began on the wall clock (EXT-X-PROGRAM-DATE-TIME), for a live stream. */
  programDateTime?: ((n: number) => Date) | undefined;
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
  const dated = (n: number) =>
    o.programDateTime === undefined
      ? []
      : [`#EXT-X-PROGRAM-DATE-TIME:${o.programDateTime(n).toISOString()}`];
  const hint =
    low?.preloadHint == null
      ? []
      : [
          `#EXT-X-PRELOAD-HINT:TYPE=PART,URI="${low.pieceUrl(low.preloadHint.n, low.preloadHint.p)}"`,
        ];
  return [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    `#EXT-X-TARGETDURATION:${String(target)}`,
    ...(low === undefined
      ? []
      : [
          `#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=${low.holdBack.toFixed(3)}`,
          `#EXT-X-PART-INF:PART-TARGET=${PART_TARGET.toFixed(3)}`,
        ]),
    ...type,
    `#EXT-X-MEDIA-SEQUENCE:${String(o.segments[0]?.n ?? 0)}`,
    "#EXT-X-INDEPENDENT-SEGMENTS",
    `#EXT-X-MAP:URI="${o.initUrl}"`,
    ...o.segments.flatMap((s) => [
      ...dated(s.n),
      ...pieces(s.n),
      `#EXTINF:${s.duration.toFixed(6)},`,
      o.segmentUrl(s.n),
    ]),
    ...(o.ended ? ["#EXT-X-ENDLIST"] : [...pieces(filling), ...hint]),
    "",
  ].join("\n");
}

/**
 * A live stream's replay window: no playlist type, so players follow its live edge, and the
 * media sequence moves on as the oldest parts are dropped. It ends once the broadcast has. At low
 * latency (`low`) it lists its last parts' pieces before each and the pieces of the part being
 * filled after the last, as they come, and lets a player hold its request until the next is
 * stored (`CAN-BLOCK-RELOAD`): played `holdBack` behind the newest, seconds from the source rather
 * than three parts.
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
