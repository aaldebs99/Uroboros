import type { EntryPatch, LibraryBulkEditBody } from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { z } from "zod";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import { entryQuery, removeEntry } from "../downloads/library.ts";
import { everyRow, inOneTransaction } from "../shared/bulk.ts";
import { editDetails } from "./details.ts";
import { setKept } from "./kept.ts";
import { setWatched } from "./progress.ts";
import { replaceTags } from "./tags.ts";

/**
 * Several of the person's library entries at once, all or nothing (docs/library.md#editing-several-
 * at-once): every id is checked to be theirs first, then all are written in one transaction, each
 * as its one-entry routes would write it, so one refused entry refuses the request and nothing
 * changes.
 */

type Db = Kysely<Database>;
type Edit = z.output<typeof LibraryBulkEditBody>["items"][number];
type Row = Awaited<ReturnType<typeof owned>>[number];

/** Each id's entry of the caller's, in the order asked; any other id refuses with 404. */
async function owned(db: Db, userId: string, ids: readonly string[]) {
  const rows = await entryQuery(db)
    .where("e.id", "in", ids)
    .where("e.user_id", "=", userId)
    .execute();
  return everyRow(ids, rows, "library entry");
}

/** A refusal about one entry of many, saying which. */
async function about<T>(row: Row, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ApiError)
      throw new ApiError(err.code, `${row.title ?? row.video_id}: ${err.message}`);
    throw err;
  }
}

/** One entry's patch, each change as its own route makes it. */
async function applyPatch(
  tx: Db,
  userId: string,
  row: Row,
  patch: z.output<typeof EntryPatch>,
): Promise<void> {
  if (patch.details !== undefined) await editDetails(tx, userId, row.id, patch.details);
  if (patch.tags !== undefined) await replaceTags(tx, row.id, patch.tags);
  if (patch.kept !== undefined) await setKept(tx, userId, row.id, patch.kept);
  if (patch.watched !== undefined) {
    await setWatched(tx, userId, { id: row.media_id, duration: row.duration }, patch.watched);
  }
}

/** By id, so two requests never take the same row locks in opposite orders. */
const byId = <T extends { id: string }>(items: readonly T[]) =>
  [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Applies each entry's own patch, all or nothing. */
export async function editEntries(db: Db, userId: string, items: readonly Edit[]): Promise<void> {
  const rows = await owned(
    db,
    userId,
    items.map((i) => i.id),
  );
  const edits = items.map((item, i) => ({ ...item, row: rows[i] as Row }));
  await inOneTransaction(db, byId(edits), (tx, { row, patch }) =>
    about(row, () => applyPatch(tx, userId, row, patch)),
  );
}

/** Removes each entry from the caller's library, all or nothing, as one removal does. */
export async function removeEntries(db: Db, userId: string, ids: readonly string[]): Promise<void> {
  await owned(db, userId, ids);
  await inOneTransaction(db, [...ids].sort(), (tx, id) => removeEntry(tx, userId, id));
}
