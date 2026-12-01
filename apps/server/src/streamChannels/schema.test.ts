import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb } from "../../test/testDb.ts";
import { insertUser } from "../../test/users.ts";
import { JobQueue } from "../jobs/queues.ts";

/** Stream checks and channels (migrations/20261130193406_stream_channels.sql, docs/streams.md). */

let t: TestDb;
beforeAll(async () => {
  t = await TestDb.create();
});
afterAll(async () => {
  await t.close();
});

let n = 0;
const channel = (userId: string, key: string, over: { check_minutes?: number | null } = {}) =>
  t.db
    .insertInto("stream_channels")
    .values({
      user_id: userId,
      channel_key: key,
      site: "twitch",
      name: `Channel ${String(++n)}`,
      live_url: `https://www.twitch.tv/c${String(n)}`,
      ...over,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

describe("the stream channels tables", () => {
  it("hold a channel once per person, and anyone else may save it too", async () => {
    const alice = await insertUser(t.db, { username: "alice-channels" });
    const bob = await insertUser(t.db, { username: "bob-channels" });
    await channel(alice, "twitch:somebody");
    await expect(channel(alice, "twitch:somebody")).rejects.toThrow(/stream_channels_user_id/);
    await expect(channel(bob, "twitch:somebody")).resolves.toBeDefined();
  });

  it("check a channel every minute to every day, or never in the background", async () => {
    const carol = await insertUser(t.db, { username: "carol-channels" });
    await expect(channel(carol, "twitch:a", { check_minutes: 1 })).resolves.toBeDefined();
    await expect(channel(carol, "twitch:b", { check_minutes: null })).resolves.toBeDefined();
    await expect(channel(carol, "twitch:c", { check_minutes: 0 })).rejects.toThrow(/check_minutes/);
    await expect(channel(carol, "twitch:d", { check_minutes: 1441 })).rejects.toThrow(
      /check_minutes/,
    );
  });

  it("go with their person, checks and channels alike", async () => {
    const dave = await insertUser(t.db, { username: "dave-channels" });
    await channel(dave, "twitch:gone");
    await t.db
      .insertInto("stream_checks")
      .values({ user_id: dave, url: "https://www.twitch.tv/gone" })
      .execute();
    await t.db.deleteFrom("users").where("id", "=", dave).execute();
    const left = await t.db
      .selectFrom("stream_channels")
      .select("id")
      .where("user_id", "=", dave)
      .unionAll(t.db.selectFrom("stream_checks").select("id").where("user_id", "=", dave))
      .execute();
    expect(left).toEqual([]);
  });

  it("put a removed channel's folder in the trash, however its row goes", async () => {
    const fay = await insertUser(t.db, { username: "fay-channels" });
    const removed = await channel(fay, "twitch:removed");
    const withUser = await channel(fay, "twitch:with-user");
    await t.db.deleteFrom("stream_channels").where("id", "=", removed.id).execute();
    await t.db.deleteFrom("users").where("id", "=", fay).execute();
    const trashed = await t.db
      .selectFrom("storage_trash")
      .select("key")
      .where("key", "in", [`.stream-channels/${removed.id}/`, `.stream-channels/${withUser.id}/`])
      .execute();
    expect(trashed).toHaveLength(2);
  });

  it("let a live check go on its own queue, a stream notice in the bell, and a rate limit in the log", async () => {
    const erin = await insertUser(t.db, { username: "erin-channels" });
    const queue = new JobQueue<{ channelId: string }>(t.db, "live");
    expect(await queue.add("check", { channelId: "c" }, { key: "live|c" })).toBe(true);
    await expect(
      t.db
        .insertInto("notices")
        .values({
          user_id: erin,
          kind: "streams",
          title: "Somebody is live",
          body: null,
          path: "/streams",
          tag: null,
        })
        .execute(),
    ).resolves.toBeDefined();
    await expect(
      t.db
        .insertInto("rate_limit_events")
        .values({
          site: "twitch.tv",
          scope: "site",
          source: "live_check",
          message: "slow down",
          until: new Date(),
          hinted: false,
          strikes: 1,
        })
        .execute(),
    ).resolves.toBeDefined();
  });
});
