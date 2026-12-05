import { randomBytes } from "node:crypto";

/** Where an upload's file goes, the same on S3 and a filesystem (docs/uploads.md). */
export function uploadKey(mediaId: string, ext: string): string {
  return `media/${mediaId}/upload.${ext}`;
}

/**
 * A fresh key for an upload's thumbnail: random each time, so a replaced thumbnail never reuses
 * the old one's key (or its cached URL).
 */
export function uploadThumbnailKey(mediaId: string, ext: string): string {
  return `media/${mediaId}/thumbnail-${randomBytes(4).toString("hex")}.${ext}`;
}

/** YYYYMMDD of `at`, in UTC. */
export const dayOf = (at: Date): string => at.toISOString().slice(0, 10).replaceAll("-", "");
