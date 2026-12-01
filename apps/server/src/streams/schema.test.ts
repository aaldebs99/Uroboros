import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb } from "../../test/testDb.ts";
import { insertUser } from "../../test/users.ts";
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
  quality: string = "1080",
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

  it("take the best available, the audio alone, or any height the source offers", async () => {
    for (const quality of ["best", "audio", "160", "1440", "2160"]) {
      await expect(
        stream(`stream|live|twitch:stream|q${quality}|${quality}`, "running", quality),
      ).resolves.toBeDefined();
    }
    for (const quality of ["1080p", "0", "worst"]) {
      await expect(
        stream(`stream|live|twitch:stream|q${quality}|${quality}`, "running", quality),
      ).rejects.toThrow(/streams_quality_check/);
    }
    const { rows } = await sql<{ def: string }>`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conname = 'stream_views_quality_check'`.execute(t.db);
    expect(rows[0]?.def).toContain("best|audio");
  });

  it("keep what the source offers, none until the probe says", async () => {
    const { id } = await stream("stream|live|twitch:stream|offers|1080");
    const row = await t.db
      .selectFrom("streams")
      .select("offers")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(row.offers).toEqual({ video: [], audio: false });
  });

  it("let a view wait on a live switch's pull, forgotten with that pull", async () => {
    const user = await insertUser(t.db, { username: `switcher${String(++n)}` });
    const now = await stream("stream|live|twitch:stream|from|1080");
    const next = await stream("stream|live|twitch:stream|from|480");
    const { id: view } = await t.db
      .insertInto("stream_views")
      .values({
        user_id: user,
        url: "https://www.twitch.tv/from",
        quality: "1080",
        state: "linked",
        stream_id: now.id,
        next_stream_id: next.id,
        switch_error: null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await t.db.deleteFrom("streams").where("id", "=", next.id).execute();
    const row = await t.db
      .selectFrom("stream_views")
      .select(["stream_id", "next_stream_id"])
      .where("id", "=", view)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ stream_id: now.id, next_stream_id: null });
  });

  it("keep no quality for a check or a saved channel", async () => {
    const { rows } = await sql<{ table_name: string }>`
      SELECT table_name FROM information_schema.columns
      WHERE column_name = 'quality' AND table_name IN ('stream_checks', 'stream_channels')`.execute(
      t.db,
    );
    expect(rows).toEqual([]);
  });

  it("keep the proxies an ad-free Twitch pull goes through, none for any other, ten at most", async () => {
    const plain = await stream("stream|live|twitch:stream|ads|1080");
    const free = await stream("stream|live|twitch:stream|ads|1080|noads");
    await t.db
      .updateTable("streams")
      .set({ ad_relay_proxies: ["a.example:1", "b.example:2"] })
      .where("id", "=", free.id)
      .execute();
    const rows = await t.db
      .selectFrom("streams")
      .select(["id", "ad_relay_proxies"])
      .where("id", "in", [plain.id, free.id])
      .execute();
    expect(Object.fromEntries(rows.map((r) => [r.id, r.ad_relay_proxies]))).toEqual({
      [plain.id]: null,
      [free.id]: ["a.example:1", "b.example:2"],
    });
    const eleven = Array.from({ length: 11 }, (_, i) => `p${String(i)}.example:80`);
    await expect(
      t.db
        .updateTable("streams")
        .set({ ad_relay_proxies: eleven })
        .where("id", "=", free.id)
        .execute(),
    ).rejects.toThrow(/check/);
  });

  it("keep a person's Twitch ads choice as the defaults until they choose, ten proxies at most", async () => {
    const user = await insertUser(t.db, { username: `twitchads${String(++n)}` });
    await t.db.insertInto("user_preferences").values({ user_id: user }).execute();
    const row = await t.db
      .selectFrom("user_preferences")
      .select(["twitch_ads_skip", "twitch_ads_proxies"])
      .where("user_id", "=", user)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ twitch_ads_skip: null, twitch_ads_proxies: null });
    const eleven = Array.from({ length: 11 }, (_, i) => `p${String(i)}.example:80`);
    await expect(
      t.db
        .updateTable("user_preferences")
        .set({ twitch_ads_proxies: eleven })
        .where("user_id", "=", user)
        .execute(),
    ).rejects.toThrow(/check/);
  });

  it("let the job queue take stream pulls", async () => {
    const queue = new JobQueue<{ streamId: string }>(t.db, "stream");
    expect(await queue.add("stream", { streamId: "s" }, { key: "stream|s" })).toBe(true);
  });
});
