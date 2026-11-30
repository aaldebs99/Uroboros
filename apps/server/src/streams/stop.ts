import type { Kysely } from "kysely";
import type { Logger } from "pino";
import type { Database } from "../db/schema.ts";
import type { MediaStore } from "../storage/index.ts";
import { streamPrefix } from "./keys.ts";
import { viewersOf } from "./views.ts";

/** Ending a stream's pull (docs/streams.md): stopped once nobody watches, its parts deleted. */

/**
 * Stops the stream unless someone watches it, under its row's lock: a probe linking a new view
 * holds the row too, so it either counts here or finds the stream stopped and starts another.
 * True when the stream is stopped.
 */
export async function stopIfUnwatched(db: Kysely<Database>, streamId: string): Promise<boolean> {
  return db.transaction().execute(async (tx) => {
    const row = await tx
      .selectFrom("streams")
      .select("state")
      .where("id", "=", streamId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) return true;
    if (row.state === "stopped") return true;
    if ((await viewersOf(tx, streamId)) > 0) return false;
    await tx
      .updateTable("streams")
      .set({ state: "stopped", stopped_at: new Date() })
      .where("id", "=", streamId)
      .execute();
    return true;
  });
}

/** A stopped stream's parts go: its files (trashed for the reaper if the store won't), its rows. */
export async function clearStream(
  deps: { db: Kysely<Database>; store: MediaStore; logger: Logger },
  streamId: string,
): Promise<void> {
  try {
    await deps.store.deletePrefix(streamPrefix(streamId));
  } catch (err) {
    deps.logger.warn({ err, streamId }, "could not delete a stream's parts; trashed");
    await deps.db
      .insertInto("storage_trash")
      .values({ key: streamPrefix(streamId) })
      .onConflict((oc) => oc.column("key").doNothing())
      .execute();
  }
  await deps.db.deleteFrom("stream_segments").where("stream_id", "=", streamId).execute();
  await deps.db.deleteFrom("stream_partials").where("stream_id", "=", streamId).execute();
}
