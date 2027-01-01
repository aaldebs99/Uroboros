import { describe, expect, it } from "vitest";
import { stillsOf } from "./pixels.ts";

/** A grid of `columns` by `rows` cells, each `w` by `h` and painted by `paint` (0 to 255). */
function gridOf(
  { columns, rows, w, h }: { columns: number; rows: number; w: number; h: number },
  paint: (cell: number, x: number, y: number, channel: number) => number,
): Uint8Array {
  const out = new Uint8Array(columns * w * rows * h * 3);
  for (let y = 0; y < rows * h; y++) {
    for (let x = 0; x < columns * w; x++) {
      const cell = Math.floor(y / h) * columns + Math.floor(x / w);
      for (let c = 0; c < 3; c++) out[(y * columns * w + x) * 3 + c] = paint(cell, x % w, y % h, c);
    }
  }
  return out;
}

describe("stillsOf", () => {
  it("cuts a grid into its stills, each squashed to the model's square, channels first", () => {
    const size = { columns: 5, rows: 5, w: 8, h: 4 };
    // Each still is one flat color of its own: 10 times its number, one more per channel.
    const grid = gridOf(size, (cell, _x, _y, c) => cell * 10 + c);
    const side = 6;
    const px = stillsOf(grid, { width: 8, height: 4, columns: 5 }, [0, 7, 24], side);
    expect(px).toHaveLength(3 * 3 * side * side);
    const flat = (still: number, channel: number) =>
      px.slice((still * 3 + channel) * side * side, (still * 3 + channel + 1) * side * side);
    for (const [at, cell] of [0, 7, 24].entries()) {
      for (const c of [0, 1, 2]) {
        // -1 to 1, as the model was trained on.
        const want = (cell * 10 + c) / 127.5 - 1;
        for (const v of flat(at, c)) expect(v).toBeCloseTo(want, 5);
      }
    }
  });

  it("resizes as Pillow's bilinear does, which the model was made with", () => {
    // PIL.Image.fromarray(8 wide, 1 tall ramp).resize((4, 4), BILINEAR), before rounding: shrinking
    // averages with a triangle as wide as the scale, which plain interpolation does not.
    const ramp = [0, 10, 20, 30, 100, 110, 120, 130];
    const grid = gridOf({ columns: 1, rows: 1, w: 8, h: 1 }, (_cell, x) => ramp[x] ?? 0);
    const px = stillsOf(grid, { width: 8, height: 1, columns: 1 }, [0], 4);
    const row = [...px.slice(0, 4)].map((v) => (v + 1) * 127.5);
    const want = [7.142857, 32.5, 97.5, 122.857143];
    for (const [i, v] of row.entries()) expect(v).toBeCloseTo(want[i] ?? 0, 3);
  });
});
