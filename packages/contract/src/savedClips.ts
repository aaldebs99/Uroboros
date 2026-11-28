import { z } from "@hono/zod-openapi";
import { ClipRange } from "./clips.ts";
import { LibraryEntry } from "./downloads.ts";

/**
 * Saved clips (docs/sharing.md#clips): a range of a video in the person's own library, kept to open
 * again from Library › Clips. A bookmark, not a file: opening one plays the video at its range.
 */

/** The longest name a clip takes. */
export const CLIP_NAME_CHARS = 200;

export const SavedClip = z
  .object({
    id: z.uuid(),
    /** The range, in seconds on the video's timeline. */
    start: z.number().min(0),
    end: z.number(),
    /** The clip's own name, apart from the video's title; null shows the video's title. */
    name: z.string().nullable(),
    savedAt: z.iso.datetime(),
    /** The video it is a clip of, as the library lists it. */
    entry: LibraryEntry,
  })
  .openapi("SavedClip");
export type SavedClip = z.infer<typeof SavedClip>;

/** What saving a clip answers: the clip, and whether this save made it (false: saved before). */
export const SaveClipAnswer = z
  .object({ clip: SavedClip, created: z.boolean() })
  .openapi("SaveClipAnswer");
export type SaveClipAnswer = z.infer<typeof SaveClipAnswer>;

/** `POST /api/library/{id}/clips`: the range to save. */
export const SaveClipBody = ClipRange;
export type SaveClipBody = z.infer<typeof SaveClipBody>;

/** `PATCH /api/library/clips/{clipId}`: the clip's own name; null or empty goes back to none. */
export const RenameClipBody = z
  .object({ name: z.string().trim().max(CLIP_NAME_CHARS).nullable() })
  .openapi("RenameClipBody");
export type RenameClipBody = z.infer<typeof RenameClipBody>;
