import { join } from "node:path";
import { mediaInputArgs } from "./ffmpegArgs.ts";

/**
 * A video's scrub previews (docs/library.md "Scrub previews"): small stills of its hover preview,
 * one every few seconds, tiled into grids that the player's scrub bar shows the moment under the
 * pointer from. Two runs of ffmpeg: the stills, then the grids, so the stills can be counted.
 */
export interface ScrubPlan {
  /** The hover preview: its path, or a presigned URL. */
  input: string;
  /** The run's folder, for the stills and the grids. */
  dir: string;
  /** Seconds between stills. */
  every: number;
  /** One still's size. */
  width: number;
  height: number;
  /** Stills along each side of a grid. */
  grid: number;
}

/** JPEG quality (2 best, 31 worst): small stills that still read well. */
const QUALITY = "4";

/** The stills, numbered from 0, in the plan's folder. */
export const scrubStillFiles = (dir: string): string => join(dir, "still-%05d.jpg");
/** Grid `n`, from 0, in the plan's folder. */
export const scrubSheetFile = (dir: string, n: number): string =>
  join(dir, `sheet-${String(n)}.jpg`);

/** The first run, after the binary: the preview read once, a still every `every` seconds. */
export function scrubStillsArgs(p: ScrubPlan): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-v",
    "error",
    ...mediaInputArgs(p.input),
    "-i",
    p.input,
    "-map",
    "0:v:0",
    "-an",
    "-sn",
    "-dn",
    "-vf",
    `fps=1/${String(p.every)},scale=${String(p.width)}:${String(p.height)}`,
    "-q:v",
    QUALITY,
    "-f",
    "image2",
    "-start_number",
    "0",
    "-y",
    scrubStillFiles(p.dir),
  ];
}

/**
 * The second run, after the binary: the stills read back in order (the run's own files, so files
 * alone) and tiled `grid` by `grid`; the last grid's empty places are left blank.
 */
export function scrubSheetsArgs(p: ScrubPlan): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-v",
    "error",
    "-protocol_whitelist",
    "file",
    "-f",
    "image2",
    "-framerate",
    "1",
    "-start_number",
    "0",
    "-i",
    scrubStillFiles(p.dir),
    "-vf",
    `tile=${String(p.grid)}x${String(p.grid)}`,
    "-q:v",
    QUALITY,
    "-f",
    "image2",
    "-start_number",
    "0",
    "-y",
    join(p.dir, "sheet-%d.jpg"),
  ];
}

/**
 * A stored grid (`input`, a file) decoded to 8-bit RGB in `output`, row by row, after the binary:
 * what smart search reads the stills from (docs/smart-search.md "Reading stills").
 */
export function gridPixelsArgs({ input, output }: { input: string; output: string }): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-v",
    "error",
    "-protocol_whitelist",
    "file",
    "-f",
    "image2",
    "-pattern_type",
    "none",
    "-i",
    input,
    "-frames:v",
    "1",
    // Whole color for every pixel, as other JPEG readers give it.
    "-sws_flags",
    "accurate_rnd+full_chroma_int+full_chroma_inp",
    "-pix_fmt",
    "rgb24",
    "-f",
    "rawvideo",
    "-y",
    output,
  ];
}
