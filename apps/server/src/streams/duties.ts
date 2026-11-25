import { sql } from "kysely";
import type { DownloadContext } from "../downloads/dispatch.ts";
import type { MediaStore } from "../storage/index.ts";
import { pullJobKey } from "./keys.ts";
import { failView } from "./link.ts";
import { clearStream, stopIfUnwatched } from "./stop.ts";
import { streamWatched } from "./views.ts";

export const STREAM_DUTY_EVERY_MS = 60_000;
/** A stream or view this young may still be starting its job, so it is left alone. */
const STARTING_MS = 2 * 60_000;
/** Stopped and failed streams are kept this long: a page may still ask how its stream ended. */
const STOPPED_KEEP_MS = 60 * 60_000;
/** Views nobody watches are kept this long. */
const VIEW_KEEP_MS = 24 * 60 * 60_000;

const ago = (ms: number) => sql<Date>`now() - make_interval(secs => ${ms / 1000})`;

/** Streams whose pull should be running (or whose replay is watched) but has no job. */
async function jobless(ctx: DownloadContext) {
  return ctx.db
    .selectFrom("streams as s")
    .select(["s.id", "s.state"])
    .where("s.state", "in", ["queued", "starting", "running"])
    .where("s.created_at", "<", ago(STARTING_MS))
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("jobs")
            .select("jobs.id")
            .where("jobs.queue", "=", "stream")
            .whereRef("jobs.key", "=", sql<string>`'stream|' || s.id`),
        ),
      ),
    )
    .execute();
}

/** Stops the stream if nobody watches it, and deletes its parts; true when it did. */
async function stopUnwatched(ctx: DownloadContext, store: MediaStore, id: string) {
  if (!(await stopIfUnwatched(ctx.db, id))) return false;
  await clearStream({ db: ctx.db, store, logger: ctx.logger }, id);
  return true;
}

/** Views still probing (or waiting for a scheduled start) whose probe job is gone. */
async function lostViews(ctx: DownloadContext): Promise<string[]> {
  const rows = await ctx.db
    .selectFrom("stream_views as v")
    .select("v.id")
    .where("v.state", "in", ["probing", "upcoming"])
    .where("v.created_at", "<", ago(STARTING_MS))
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("jobs")
            .select("jobs.id")
            .where("jobs.queue", "=", "probe")
            .whereRef("jobs.key", "=", sql<string>`'stream-probe|' || v.id`),
        ),
      ),
    )
    .execute();
  return rows.map((r) => r.id);
}

/**
 * The leader's streams duty (docs/streams.md), every minute: a pull whose job is gone (a replica
 * that died) gets it back while watched and is stopped, its parts deleted, once not; an ended
 * stream is stopped once nobody watches its replay; a view whose probe went missing fails as
 * lost; stopped streams are forgotten after an hour (the trigger trashes each folder) and views
 * nobody watches after a day.
 */
export async function reconcileStreams(ctx: DownloadContext, store: MediaStore) {
  let readded = 0;
  let stopped = 0;
  for (const { id } of await jobless(ctx)) {
    if (await streamWatched(ctx.db, id)) {
      await ctx.queues.stream.add("stream", { streamId: id }, { key: pullJobKey(id) });
      readded++;
    } else if (await stopUnwatched(ctx, store, id)) {
      stopped++;
    }
  }
  const ended = await ctx.db
    .selectFrom("streams")
    .select("id")
    .where("state", "=", "ended")
    .execute();
  for (const { id } of ended) {
    if (!(await streamWatched(ctx.db, id)) && (await stopUnwatched(ctx, store, id))) stopped++;
  }
  const lost = await lostViews(ctx);
  for (const id of lost) {
    await failView(ctx.db, id, {
      kind: "lost",
      message: "The stream's probe went missing: try again.",
    });
  }
  const swept = await ctx.db
    .deleteFrom("streams")
    .where("state", "in", ["stopped", "failed"])
    .where("stopped_at", "<", ago(STOPPED_KEEP_MS))
    .executeTakeFirst();
  await ctx.db
    .deleteFrom("stream_views as v")
    .where("v.created_at", "<", ago(VIEW_KEEP_MS))
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("stream_view_live as l")
            .select("l.view_id")
            .whereRef("l.view_id", "=", "v.id")
            .where("l.alive_until", ">", sql<Date>`now()`),
        ),
      ),
    )
    .execute();
  return { readded, stopped, lost: lost.length, swept: Number(swept.numDeletedRows) };
}
