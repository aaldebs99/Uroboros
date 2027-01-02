import { STILL_GRID, type SearchStill } from "@uroboros/contract";

import { cn } from "@/lib/utils";

/** The share of the way across (or down) a grid that puts cell `n` of `STILL_GRID` in view. */
const along = (n: number) => `${String((n / (STILL_GRID - 1)) * 100)}%`;

/**
 * A still of the video (docs/library.md "Scrub previews"), cut from the grid it is in: it covers the
 * 16:9 box it is put in, whatever its video's shape, cropped as `object-cover` crops a thumbnail.
 */
export function StillPicture({ still }: { still: SearchStill }) {
  const wide = still.width / still.height > 16 / 9;
  return (
    <span aria-hidden className="relative block size-full overflow-hidden">
      <span
        data-still
        className={cn(
          "absolute top-1/2 left-1/2 block -translate-1/2 bg-no-repeat",
          wide ? "h-full" : "w-full",
        )}
        style={{
          aspectRatio: `${String(still.width)} / ${String(still.height)}`,
          backgroundImage: `url("${still.gridUrl}")`,
          backgroundSize: `${String(STILL_GRID * 100)}% ${String(STILL_GRID * 100)}%`,
          backgroundPosition: `${along(still.at % STILL_GRID)} ${along(Math.floor(still.at / STILL_GRID))}`,
        }}
      />
    </span>
  );
}
