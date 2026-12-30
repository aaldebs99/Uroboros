import type { LibraryPageEntry } from "@uroboros/contract";

/** A library page's tile: a downloaded video in the person's own library, for the grid's tests. */
export function entryFixture(over: Partial<LibraryPageEntry> = {}): LibraryPageEntry {
  return {
    id: "0190a3f2-7c1e-7000-8000-000000000001",
    mediaId: "0190a3f2-7c1e-7000-9000-000000000001",
    title: "Video 1",
    channel: "Blender",
    uploadDate: "2008-05-20",
    duration: 596,
    thumbnailUrl: null,
    previewUrl: null,
    hasVideo: false,
    profileName: "Best up to 1080p (MP4)",
    origin: "download",
    sizeBytes: 1024,
    container: "mp4",
    addedAt: "2026-11-22T10:00:00.000Z",
    progress: null,
    tags: [],
    kept: false,
    subscription: null,
    channelKey: "a2V5",
    webpageUrl: null,
    sponsorSegmentsRefetchable: false,
    refetchable: false,
    playlistIds: [],
    sponsorLabel: null,
    ...over,
  };
}

/** A subscription whose retention may remove what it brought, so Keep matters. */
export const RETAINED = {
  id: "0190a3f2-7c1e-7000-8000-00000000aaaa",
  title: "NASA",
  hasRetention: true,
};
