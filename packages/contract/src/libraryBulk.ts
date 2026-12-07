import { z } from "@hono/zod-openapi";
import { idsBody, patchesBody } from "./bulk.ts";
import { TagsBody } from "./library.ts";
import { EntryDetailsBody } from "./uploads.ts";

/**
 * Several library entries at once, all or nothing (docs/library.md#editing-several-at-once): each
 * entry's own patch, as its one-entry routes would take it, or ids to remove.
 */

/**
 * One entry's changes: its details (`PATCH /api/library/{id}/details`), its tags in full (`PUT
 * …/tags`), Keep (`PUT …/kept`) and watched (`PUT …/watched`), each only when given.
 */
export const EntryPatch = z
  .object({
    details: EntryDetailsBody.refine((d) => Object.values(d).some((v) => v !== undefined), {
      message: "no details to change",
    }).optional(),
    tags: TagsBody.shape.tags.optional(),
    kept: z.boolean().optional(),
    watched: z.boolean().optional(),
  })
  .refine((p) => Object.values(p).some((v) => v !== undefined), { message: "nothing to change" })
  .openapi("EntryPatch");
export type EntryPatch = z.input<typeof EntryPatch>;

/** Each entry's own patch, applied all or nothing (`POST /api/library/bulk/edit`). */
export const LibraryBulkEditBody = patchesBody("LibraryBulkEditBody", EntryPatch);
export type LibraryBulkEditBody = z.input<typeof LibraryBulkEditBody>;
export type EntryEdit = LibraryBulkEditBody["items"][number];

/** Entries to remove from the caller's library, all or nothing (`POST /api/library/bulk/delete`). */
export const LibraryIdsBody = idsBody("LibraryIdsBody");
export type LibraryIdsBody = z.infer<typeof LibraryIdsBody>;

/** Entries to take out of one playlist (`POST /api/playlists/{id}/items/remove`). */
export const PlaylistItemIdsBody = idsBody("PlaylistItemIdsBody");
export type PlaylistItemIdsBody = z.infer<typeof PlaylistItemIdsBody>;
