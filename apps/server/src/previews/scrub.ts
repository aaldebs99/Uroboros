/**
 * Scrub previews (docs/library.md "Scrub previews"): small stills of a video's hover preview, one
 * every few seconds, tiled into grids, and the WebVTT index the player's scrub bar reads them by
 * (a `metadata` track labelled `thumbnails`, each cue a still's place in its grid).
 */
import { STILL_GRID } from "@uroboros/contract";

/** Stills along each side of a grid: 25 to a grid, about a quarter of a megabyte. */
export const GRID = STILL_GRID;
/** A still's long side: crisp in the scrub bar's preview box, which is at most 192 px wide. */
export const STILL_LONG_SIDE = 320;
/** About as many stills as a long scrub bar can point at, for a video up to this long. */
const STILLS_PER_VIDEO = 300;
/** Never further apart than this, however long the video. */
const MAX_EVERY_SECONDS = 10;

/**
 * Seconds between stills: one a second up to five minutes, then about 300 stills, never further
 * apart than 10 s (an hour has 360). A length that isn't known takes one a second.
 */
export function scrubEvery(durationSeconds: number): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return 1;
  return Math.min(MAX_EVERY_SECONDS, Math.max(1, Math.ceil(durationSeconds / STILLS_PER_VIDEO)));
}

const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));

/** One still's size: the video's shape at 320 on its long side, both even, never scaled up. */
export function stillSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, STILL_LONG_SIDE / Math.max(width, height));
  return { width: even(width * scale), height: even(height * scale) };
}

/** How many grids `frames` stills take. */
export const scrubSheets = (frames: number): number => Math.ceil(frames / (GRID * GRID));

/** The folder of a media's scrub previews, beside its hover preview: nothing else goes in it. */
export const scrubPrefix = (mediaId: string): string => `.previews/${mediaId}/`;

/** Where grid `n` of a media's scrub previews is stored. */
export const scrubSheetKey = (mediaId: string, n: number): string =>
  `${scrubPrefix(mediaId)}scrub-${String(n)}.jpg`;

/** What the index is made from: the stills' interval, count and size. */
export interface ScrubIndex {
  every: number;
  frames: number;
  width: number;
  height: number;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** A cue time, `hh:mm:ss.mmm`. */
function cueTime(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor(ms / 60_000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

/**
 * The WebVTT index: still `i` covers `[i·every, (i+1)·every)` (the picture at its middle, as
 * ffmpeg's `fps` filter picks it) and points at its place in its grid, by a URL relative to the
 * index (`scrub/<grid>`), so the same index serves the library and a public link. Past the last
 * cue the player keeps the last still.
 */
export function scrubVtt({ every, frames, width, height }: ScrubIndex): string {
  const perSheet = GRID * GRID;
  const cues: string[] = [];
  for (let i = 0; i < frames; i++) {
    const at = i % perSheet;
    const x = (at % GRID) * width;
    const y = Math.floor(at / GRID) * height;
    const sheet = Math.floor(i / perSheet);
    cues.push(
      `${cueTime(i * every)} --> ${cueTime((i + 1) * every)}\n` +
        `scrub/${String(sheet)}#xywh=${String(x)},${String(y)},${String(width)},${String(height)}`,
    );
  }
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
}
