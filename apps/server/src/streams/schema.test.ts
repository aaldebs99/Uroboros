import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb } from "../../test/testDb.ts";
import type { StreamQualityColumn } from "../db/streamsSchema.ts";
import { JobQueue } from "../jobs/queues.ts";

/** The streams tables (migrations/20261125214353_streams.sql, docs/streams.md). */

let t: TestDb;
beforeAll(async () => {
  t = await TestDb.create();
});
afterAll(async () => {
  await t.close();
});

let n = 0;
/** A stream row in `state` under `key`: just the columns a stream can't go without. */
const stream = (
  key: string,
  state: "running" | "stopped" | "ended" = "running",
  quality: StreamQualityColumn = "1080",
) =>
  t.db
    .insertInto("streams")
    .values({
      stream_key: key,
      mode: "live",
      quality,
      url: `https://www.twitch.tv/s${String(++n)}`,
      extractor: "twitch:stream",
      video_id: String(n),
      info: JSON.stringify({ title: "A stream" }),
      plan: JSON.stringify({ copyAudio: true }),
      state,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

describe("the streams tables", () => {
  it("put a stream's folder in the trash when its row goes, however it goes", async () => {
    const { id } = await stream("stream|live|twitch:stream|a|1080");
    await t.db.deleteFrom("streams").where("id", "=", id).execute();
    const trashed = await t.db.selectFrom("storage_trash").select("key").execute();
    expect(trashed.map((r) => r.key)).toContain(`.streams/${id}/`);
  });

  it("hold one active stream per key; a stopped one leaves the key free", async () => {
    const key = "stream|live|twitch:stream|b|1080";
    const first = await stream(key);
    await expect(stream(key)).rejects.toThrow(/streams_active_key/);
    await t.db
      .updateTable("streams")
      .set({ state: "stopped" })
      .where("id", "=", first.id)
      .execute();
    await expect(stream(key)).resolves.toBeDefined();
    await expect(stream(key, "ended")).rejects.toThrow(/streams_active_key/);
  });

  it("take the best available quality, as views and pulls", async () => {
    await expect(
      stream("stream|live|twitch:stream|best|best", "running", "best"),
    ).resolves.toBeDefined();
    const { rows } = await sql<{ def: string }>`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conname = 'stream_views_quality_check'`.execute(t.db);
    expect(rows[0]?.def).toContain("'best'");
  });

  it("let the job queue take stream pulls", async () => {
    const queue = new JobQueue<{ streamId: string }>(t.db, "stream");
    expect(await queue.add("stream", { streamId: "s" }, { key: "stream|s" })).toBe(true);
  });
});
