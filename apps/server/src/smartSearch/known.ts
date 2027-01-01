import { MODELS } from "./models.ts";

/**
 * A picture whose vector is known (docs/smart-search.md "GPU"): a GPU reads it before it is trusted
 * with any other. Made here, so there is no file to ship: a color ramp under a checkerboard.
 */
export function knownPicture(side: number): Float32Array {
  const area = side * side;
  const out = new Float32Array(3 * area);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const dark = (Math.floor((x * 8) / side) + Math.floor((y * 8) / side)) % 2 === 0;
      const at = y * side + x;
      out[at] = (x / side) * 2 - 1;
      out[area + at] = dark ? -0.5 : 0.5;
      out[2 * area + at] = (y / side) * 2 - 1;
    }
  }
  return out;
}

/** The first numbers of its vector, by model, as the CPU gives them at full precision. */
export const KNOWN_ANSWERS: Record<string, readonly number[]> = {
  [MODELS.base.id]: [
    -0.0151, -0.0119, 0.0101, 0.0059, 0.015, 0.0175, 0.0006, 0.0038, -0.0123, -0.0065, 0.0034,
    0.0032, -0.0149, 0.0146, 0.0014, 0.0276, 0.0005, 0.0098, -0.0251, -0.007, -0.0051, 0.0002,
    0.0027, -0.0032, -0.0166, -0.0189, -0.02, -0.0212, 0.0275, 0.0021, 0.0128, 0.0005,
  ],
  [MODELS.large.id]: [
    -0.0107, 0.0027, 0.0058, -0.0179, 0.0087, 0.0117, -0.039, -0.0272, -0.0043, -0.011, 0.0093,
    0.0077, 0.0097, -0.0028, -0.0192, 0.0088, 0.0066, 0.0423, 0.003, 0.0133, -0.0401, -0.5079,
    -0.0073, -0.0015, -0.0208, 0.0131, 0.0093, -0.018, -0.0083, 0.0036, 0.0216, 0.0256,
  ],
};
