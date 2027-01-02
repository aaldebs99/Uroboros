import type { SearchIn } from "@uroboros/contract";
import { ApiError } from "../api/errors.ts";
import type { PictureQuery } from "../smartSearch/service.ts";
import type { Cursor } from "./cursor.ts";

/** A search's words as what to look for in the pictures; null when it goes by the words alone. */
export type LookFor = (q: string) => Promise<PictureQuery | null>;

/**
 * What a search looks for in the pictures, if it does: a "quoted phrase" is exactly those words. When
 * the model doesn't answer, a search goes by its words alone; one kept to the pictures has none to
 * go by, and is `unavailable`, to be tried again: an empty page would say that none shows it. A
 * search's pages are ranked alike, or videos would be skipped or listed twice: words alone when the
 * first page was, and `unavailable` when it wasn't and the model doesn't answer now.
 */
export async function inThePictures(
  f: { q?: string | undefined; in?: SearchIn | undefined },
  cursor: Cursor | null,
  lookFor: LookFor | undefined,
): Promise<PictureQuery | null> {
  if (f.q === undefined || (f.in !== undefined && f.in !== "picture")) return null;
  if (lookFor === undefined || f.q.includes('"')) return null;
  if (cursor !== null && cursor.pictures !== true) return null;
  const pictures = await lookFor(f.q);
  if (pictures === null && (cursor !== null || f.in === "picture"))
    throw new ApiError("unavailable", "smart search isn't ready; try again in a moment");
  return pictures;
}
