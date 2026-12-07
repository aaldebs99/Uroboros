import { describe, expect, it } from "vitest";
import {
  BULK_MAX,
  LibraryBulkEditBody,
  LibraryIdsBody,
  LibraryPageEntry,
  PlaylistItemIdsBody,
} from "./index.ts";

const id = (n: number) => `0190a3f2-7c1e-7000-8000-${String(n).padStart(12, "0")}`;

describe("library bulk bodies", () => {
  it("take each entry's own patch: details, tags, Keep and watched", () => {
    const items = [
      { id: id(1), patch: { details: { creator: " Blender " }, kept: true } },
      { id: id(2), patch: { tags: ["Music", "music", " live "], watched: false } },
    ];
    expect(LibraryBulkEditBody.parse({ items })).toEqual({
      items: [
        { id: id(1), patch: { details: { creator: "Blender" }, kept: true } },
        { id: id(2), patch: { tags: ["music", "live"], watched: false } },
      ],
    });
  });

  it("refuse a patch that changes nothing, or one refused on its own", () => {
    for (const patch of [
      {},
      { details: { creator: " " } },
      { tags: Array.from({ length: 21 }, (_, i) => `t${String(i)}`) },
      { tags: ["x".repeat(33)] },
    ]) {
      expect(
        LibraryBulkEditBody.safeParse({ items: [{ id: id(1), patch }] }).success,
        JSON.stringify(patch),
      ).toBe(false);
    }
  });

  it("take up to the most ids at once, each once", () => {
    const ids = Array.from({ length: BULK_MAX }, (_, i) => id(i));
    for (const body of [LibraryIdsBody, PlaylistItemIdsBody]) {
      expect(body.parse({ ids })).toEqual({ ids });
      expect(body.safeParse({ ids: [...ids, id(BULK_MAX)] }).success).toBe(false);
      expect(body.safeParse({ ids: [id(1), id(1)] }).success).toBe(false);
    }
  });

  it("read a page entry from a replica that doesn't say its playlists as in none", () => {
    expect(LibraryPageEntry.pick({ playlistIds: true }).parse({})).toEqual({ playlistIds: [] });
  });
});
