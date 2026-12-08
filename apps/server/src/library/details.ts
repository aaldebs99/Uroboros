import type { EntryDetailsBody } from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { z } from "zod";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import { ownEntry } from "../downloads/library.ts";
import { contentTypeOf } from "../storage/contentType.ts";
import type { MediaStore } from "../storage/store.ts";
import { imageExt } from "../uploads/images.ts";
import { uploadThumbnailKey } from "../uploads/keys.ts";
import { inTransaction } from "../shared/bulk.ts";
import { moveUpload, saveOwnDetails, uploadChannel } from "./ownDetails.ts";
import { UPLOAD_EXTRACTOR } from "./platform.ts";

/**
 * Editing a video's details: its uploader, on their own entry, changes an upload's title,
 * description, channel or thumbnail for everyone who holds it (docs/uploads.md#editing), the
 * channel joining theirs of that name for them; anyone else gives any video of theirs a title,
 * description and channel of their own, for themselves alone (docs/library.md#your-own-details).
 */

/**
 * The caller's entry of a video they uploaded, with its shared title (never anyone's own, which a
 * storage key must not take); 404 for someone else's entry, 403 otherwise.
 */
async function editableUpload(db: Kysely<Database>, userId: string, entryId: string) {
  const entry = await ownEntry(db, userId, entryId);
  const media = await db
    .selectFrom("media")
    .select(["extractor", "uploaded_by", "title"])
    .where("id", "=", entry.media_id)
    .executeTakeFirstOrThrow();
  if (media.extractor !== UPLOAD_EXTRACTOR) {
    throw new ApiError("forbidden", "a downloaded video is described by its site");
  }
  if (media.uploaded_by !== userId)
    throw new ApiError("forbidden", "only its uploader can edit it");
  return { ...entry, title: media.title };
}

/**
 * Changes the details given: for everyone on the caller's own upload (its channel credited by the
 * name of theirs it joins), for them alone otherwise.
 */
export async function editDetails(
  db: Kysely<Database>,
  userId: string,
  entryId: string,
  body: z.output<typeof EntryDetailsBody>,
): Promise<void> {
  const entry = await ownEntry(db, userId, entryId);
  const media = await db
    .selectFrom("media")
    .select(["extractor", "uploaded_by"])
    .where("id", "=", entry.media_id)
    .executeTakeFirstOrThrow();
  if (media.extractor !== UPLOAD_EXTRACTOR || media.uploaded_by !== userId) {
    await saveOwnDetails(db, userId, entryId, body);
    return;
  }
  await inTransaction(db, async (tx) => {
    const credit =
      body.creator === undefined ? null : await uploadChannel(tx, userId, body.creator);
    await tx
      .updateTable("media")
      .set({
        ...(body.title === undefined ? {} : { title: body.title }),
        ...(body.description === undefined ? {} : { description: body.description }),
        ...(credit === null ? {} : { channel: credit.name, uploader: credit.name }),
        updated_at: new Date(),
      })
      .where("id", "=", entry.media_id)
      .execute();
    if (credit !== null) await moveUpload(tx, userId, entry.media_id, credit.move);
  });
}

/**
 * Replaces the thumbnail (JPEG, PNG or WebP by its bytes) under a fresh key, so its URL changes;
 * a trigger trashes the old file, each replacement's under the row lock its update takes, so two
 * at once lose none (migrations/20261205035234_trash_replaced_keys.sql).
 */
export async function replaceThumbnail(
  db: Kysely<Database>,
  store: MediaStore,
  userId: string,
  entryId: string,
  bytes: Uint8Array,
): Promise<void> {
  const entry = await editableUpload(db, userId, entryId);
  const ext = imageExt(bytes);
  if (ext === null)
    throw new ApiError("bad_request", "a thumbnail must be a JPEG, PNG or WebP image");
  const key = uploadThumbnailKey(entry.media_id, ext);
  await store.putBytes(key, Buffer.from(bytes), contentTypeOf(ext));
  await db
    .updateTable("media")
    .set({ thumbnail_key: key, thumbnail_bytes: bytes.length, updated_at: new Date() })
    .where("id", "=", entry.media_id)
    .execute();
}
