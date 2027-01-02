/**
 * Stills as the model takes them (docs/smart-search.md "Reading stills"): each cut from its grid and
 * squashed to the model's square, -1 to 1, channels first. The resize is Pillow's bilinear, which
 * the model was trained with; another one (sharp's, ffmpeg's) moves every vector a little.
 */

/** Where one output pixel reads from: the first input pixel, and the weight of each from there. */
interface Reach {
  from: number;
  weights: number[];
}

/**
 * Each output pixel's reach over `input` pixels resized to `side`: a triangle, as wide as the scale
 * when it shrinks, so every input pixel counts.
 */
function reaches(input: number, side: number): Reach[] {
  const scale = input / side;
  const support = Math.max(1, scale);
  return Array.from({ length: side }, (_, o) => {
    const center = (o + 0.5) * scale;
    const from = Math.max(0, Math.trunc(center - support + 0.5));
    const to = Math.min(input, Math.trunc(center + support + 0.5));
    const raw = Array.from({ length: to - from }, (_, i) =>
      Math.max(0, 1 - Math.abs((from + i - center + 0.5) / support)),
    );
    const total = raw.reduce((sum, w) => sum + w, 0);
    return { from, weights: raw.map((w) => w / total) };
  });
}

/** The weighted sum of the numbers in `of` from `start`, every `step`. */
function weighted(
  of: ArrayLike<number>,
  start: number,
  step: number,
  weights: readonly number[],
): number {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) sum += (of[start + i * step] ?? 0) * (weights[i] ?? 0);
  return sum;
}

/** A grid of stills as its JPEG decodes: one still's size, and how many go across. */
export interface GridShape {
  width: number;
  height: number;
  columns: number;
}

/**
 * The stills `which` (by their number in the grid, row by row) of a grid decoded to 8-bit RGB, as
 * one batch of the model's input.
 */
export function stillsOf(
  grid: Uint8Array,
  { width, height, columns }: GridShape,
  which: readonly number[],
  side: number,
): Float32Array {
  const across = reaches(width, side);
  const down = reaches(height, side);
  const area = side * side;
  const out = new Float32Array(which.length * 3 * area);
  // The still squashed across alone, before down.
  const half = new Float32Array(height * side);
  for (const [n, still] of which.entries()) {
    const left = (still % columns) * width;
    const top = Math.floor(still / columns) * height;
    for (let channel = 0; channel < 3; channel++) {
      for (let y = 0; y < height; y++) {
        const row = ((top + y) * columns * width + left) * 3 + channel;
        for (const [x, { from, weights }] of across.entries()) {
          half[y * side + x] = weighted(grid, row + from * 3, 3, weights);
        }
      }
      const at = (n * 3 + channel) * area;
      for (const [y, { from, weights }] of down.entries()) {
        for (let x = 0; x < side; x++) {
          out[at + y * side + x] = weighted(half, from * side + x, side, weights) / 127.5 - 1;
        }
      }
    }
  }
  return out;
}
