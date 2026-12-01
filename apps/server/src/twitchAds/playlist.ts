/**
 * Twitch's media playlist as the relay reads it, and the playlist it serves ffmpeg in its place
 * (docs/streams.md "Twitch ads").
 */

/** One segment: its absolute address, length (s), clock time (ms, from PROGRAM-DATE-TIME) and kind. */
export interface Segment {
  uri: string;
  duration: number;
  at: number | null;
  /** Its media sequence number in the playlist it came from. */
  msn: number;
  /** An ad Twitch stitched in: titled other than `live`, or inside a `twitch-stitched-ad` range. */
  ad: boolean;
  /**
   * The `#EXT-X-MAP` line naming its init segment, its address made absolute: the moov box that a
   * broadcast Twitch sends as fMP4 needs ahead of its fragments; null for MPEG-TS.
   */
  map: string | null;
}

export interface MediaPlaylist {
  targetDuration: number;
  segments: Segment[];
  /** The broadcast is over (`#EXT-X-ENDLIST`). */
  ended: boolean;
}

/** What `#EXT-X-DATERANGE` says of a stitched ad: from when, for how long (ms). */
function adRange(line: string): [number, number] | null {
  if (!line.includes('CLASS="twitch-stitched-ad"')) return null;
  const start = /START-DATE="([^"]+)"/.exec(line)?.[1];
  const duration = /DURATION=([0-9.]+)/.exec(line)?.[1];
  if (start === undefined || duration === undefined) return null;
  const from = Date.parse(start);
  return Number.isNaN(from) ? null : [from, from + Number(duration) * 1000];
}

const value = (line: string) => line.slice(line.indexOf(":") + 1);

/** An `#EXT-X-MAP` line with its `URI` resolved against `base`, whatever else it says kept. */
const absoluteMap = (line: string, base: string) =>
  line.replace(/URI="([^"]*)"/, (_, uri: string) => `URI="${new URL(uri, base).toString()}"`);

/** Reads a media playlist, its segments' addresses resolved against `base` (the playlist's own). */
export function parseMediaPlaylist(body: string, base: string): MediaPlaylist {
  const ranges: [number, number][] = [];
  const raw: Omit<Segment, "ad">[] = [];
  const titles: string[] = [];
  let targetDuration = 0;
  let msn = 0;
  let ended = false;
  let at: number | null = null;
  // As HLS reads it: a map holds for every segment after it, until the next.
  let map: string | null = null;
  let inf: { duration: number; title: string } | null = null;
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith("#EXT-X-TARGETDURATION:")) targetDuration = Number(value(line));
    else if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) msn = Number(value(line));
    else if (line.startsWith("#EXT-X-ENDLIST")) ended = true;
    else if (line.startsWith("#EXT-X-MAP:")) map = absoluteMap(line, base);
    else if (line.startsWith("#EXT-X-DATERANGE:")) {
      const r = adRange(line);
      if (r !== null) ranges.push(r);
    } else if (line.startsWith("#EXT-X-PROGRAM-DATE-TIME:")) {
      const t = Date.parse(value(line));
      at = Number.isNaN(t) ? null : t;
    } else if (line.startsWith("#EXTINF:")) {
      const [duration = "0", ...title] = value(line).split(",");
      inf = { duration: Number(duration), title: title.join(",").trim() };
    } else if (line !== "" && !line.startsWith("#") && inf !== null) {
      raw.push({ uri: new URL(line, base).toString(), duration: inf.duration, at, msn, map });
      titles.push(inf.title);
      msn++;
      at = null;
      inf = null;
    }
  }
  const inAd = (t: number | null) => t !== null && ranges.some(([from, to]) => t >= from && t < to);
  const segments = raw.map((s, i) => {
    const title = titles[i] ?? "";
    return { ...s, ad: (title !== "" && title !== "live") || inAd(s.at) };
  });
  return { targetDuration, segments, ended };
}

/** Whether a playlist carries an ad anywhere in it. */
export const hasAd = (p: MediaPlaylist): boolean => p.segments.some((s) => s.ad);

interface Relayed {
  segment: Segment;
  seq: number;
  /** The first segment of a session after another: `#EXT-X-DISCONTINUITY` before it. */
  discontinuity: boolean;
}

/**
 * The relay's playlist: the broadcast's segments, from whichever session they came, under one media
 * sequence of its own, a sliding window of the newest `max`, `#EXT-X-DISCONTINUITY` where a session
 * takes over (counted once it slides out, as HLS asks). An fMP4 broadcast's init segment
 * (`#EXT-X-MAP`, version 6) is named ahead of the first segment and wherever it changes, and again
 * after each discontinuity, so a session swapped in brings its own.
 */
export class RelayWindow {
  private readonly segments: Relayed[] = [];
  private nextSeq = 0;
  private discontinuitySeq = 0;
  private ended = false;

  constructor(private readonly max: number) {}

  /** Adds segments, the first marked as a new session's when `discontinuity`. */
  append(segments: readonly Segment[], discontinuity: boolean): void {
    segments.forEach((segment, i) => {
      this.segments.push({ segment, seq: this.nextSeq++, discontinuity: discontinuity && i === 0 });
    });
    while (this.segments.length > this.max) {
      if (this.segments.shift()?.discontinuity === true) this.discontinuitySeq++;
    }
  }

  /** The broadcast is over: the playlist ends. */
  end(): void {
    this.ended = true;
  }

  size(): number {
    return this.segments.length;
  }

  /** The clock time of the newest segment relayed, null before any (or without times). */
  lastAt(): number | null {
    return this.segments.at(-1)?.segment.at ?? null;
  }

  render(): string {
    const longest = Math.max(1, ...this.segments.map((r) => r.segment.duration));
    const fmp4 = this.segments.some((r) => r.segment.map !== null);
    const lines = [
      "#EXTM3U",
      `#EXT-X-VERSION:${fmp4 ? "6" : "3"}`,
      `#EXT-X-TARGETDURATION:${String(Math.ceil(longest))}`,
      `#EXT-X-MEDIA-SEQUENCE:${String(this.segments[0]?.seq ?? this.nextSeq)}`,
      `#EXT-X-DISCONTINUITY-SEQUENCE:${String(this.discontinuitySeq)}`,
    ];
    let map: string | null = null;
    for (const { segment, discontinuity } of this.segments) {
      if (discontinuity) {
        lines.push("#EXT-X-DISCONTINUITY");
        map = null;
      }
      if (segment.map !== null && segment.map !== map) lines.push(segment.map);
      map = segment.map;
      if (segment.at !== null) {
        lines.push(`#EXT-X-PROGRAM-DATE-TIME:${new Date(segment.at).toISOString()}`);
      }
      lines.push(`#EXTINF:${segment.duration.toFixed(3)},`, segment.uri);
    }
    if (this.ended) lines.push("#EXT-X-ENDLIST");
    return `${lines.join("\n")}\n`;
  }
}
