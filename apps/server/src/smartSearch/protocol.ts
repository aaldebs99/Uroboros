import type { GridShape } from "./pixels.ts";

/**
 * What a replica and its model processes say to each other (docs/smart-search.md "The model's
 * processes"). A process holds one half of a model: the words' or the pictures'.
 */

export type Half = "words" | "pictures";

/** How a model process starts: its half, the model's folder on this machine, and what it may use. */
export interface EmbedderStart {
  half: Half;
  model: string;
  folder: string;
  threads: number;
  gpu: boolean;
}

export type Ask =
  | { id: number; words: string }
  /** The stills `which` of a grid, decoded to 8-bit RGB in `file`. */
  | { id: number; file: string; grid: GridShape; which: number[] };

export type Answer =
  | { id: number; vectors: Float32Array[] }
  | { id: number; error: string }
  /** Said once, by a process that was to use the GPU and won't. */
  | { gpuRefused: string };
