import { STILL_GRID, type SearchStill } from "@uroboros/contract";

/** The share of the way across (or down) a grid that puts cell `n` of `STILL_GRID` in view. */
const along = (n: number) => `${String((n / (STILL_GRID - 1)) * 100)}%`;

/** A still of the video (docs/library.md "Scrub previews"), cut from the grid it is in. */
export function StillPicture({ still }: { still: SearchStill }) {
  return (
    <span
      aria-hidden
      data-still
      className="block size-full bg-no-repeat"
      style={{
        backgroundImage: `url("${still.gridUrl}")`,
        backgroundSize: `${String(STILL_GRID * 100)}% ${String(STILL_GRID * 100)}%`,
        backgroundPosition: `${along(still.at % STILL_GRID)} ${along(Math.floor(still.at / STILL_GRID))}`,
      }}
    />
  );
}
