import type { LibraryPageEntry, SearchHit, SearchHitSource, SearchStill } from "@uroboros/contract";

/** The places a search found an entry in, the strongest first; a replica that lists none says one. */
export function hitsOf(entry: LibraryPageEntry): readonly SearchHit[] {
  return entry.matches ?? (entry.match == null ? [] : [entry.match]);
}

/** Its title or channel, when the search found it there, with the words marked. */
export function markedIn(entry: LibraryPageEntry, source: SearchHitSource): SearchHit | undefined {
  return hitsOf(entry).find((hit) => hit.in === source);
}

/** The places the tile lists: its title and channel carry their own marks. */
export function listedHits(entry: LibraryPageEntry): readonly SearchHit[] {
  return hitsOf(entry).filter((hit) => hit.in !== "title" && hit.in !== "channel");
}

/** The still to show in place of its thumbnail: what the search found it by, before anything else. */
export function stillOf(entry: LibraryPageEntry): { still: SearchStill; start: number } | null {
  const [first] = hitsOf(entry);
  return first?.still === undefined ? null : { still: first.still, start: first.start ?? 0 };
}

/**
 * The watch page's search for an entry: `?t=` at the strongest match's moment when it has one (a
 * chapter, what was said); otherwise none, and the video resumes where the person left off.
 */
export function openingSearch(entry: LibraryPageEntry): { search?: { t: number } } {
  const start = hitsOf(entry)[0]?.start ?? null;
  return start === null ? {} : { search: { t: Math.floor(start) } };
}
