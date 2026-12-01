import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { liveJobs } from "../../test/jobs.ts";
import { TestDb } from "../../test/testDb.ts";
import { checkDueChannels, checkLooked, liveCheckKey, LOOK_FRESH_MS } from "./due.ts";

/** Saved stream channels' background live checks, queued as they fall due (docs/streams.md#channels). */

let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

/** A channel of a new person's, checked every `minutes` and due `dueMin` minutes from now. */
async function channel(minutes: number | null, dueMin: number) {
  const { userId } = await signedIn(t.db, { username: `ld${String(++n)}` });
  const { id } = await t.db
    .insertInto("stream_channels")
    .values({
      user_id: userId,
      channel_key: `twitch:c${String(n)}`,
      site: "twitch",
      name: `c${String(n)}`,
      live_url: `https://www.twitch.tv/c${String(n)}`,
      check_minutes: minutes,
      next_check_at: sql<Date>`now() + make_interval(mins => ${dueMin})`,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return { id, userId };
}

const queued = async () => (await liveJobs(t.db, "live")).map((j) => j.key);
const nextOf = async (id: string) =>
  (
    await t.db
      .selectFrom("stream_channels")
      .select("next_check_at")
      .where("id", "=", id)
      .executeTakeFirstOrThrow()
  ).next_check_at;

describe("checkDueChannels", () => {
  it("queues a due channel's check once, moving its next check on by its rate", async () => {
    const due = await channel(5, -1);
    const later = await channel(5, 3);
    expect(await checkDueChannels(h.ctx)).toBeGreaterThanOrEqual(1);
    expect(await queued()).toContain(liveCheckKey(due.id));
    expect(await queued()).not.toContain(liveCheckKey(later.id));
    const next = await nextOf(due.id);
    expect(next?.getTime()).toBeGreaterThan(Date.now() + 3 * 60_000);
    // Claimed: the next pass finds it not due.
    await checkDueChannels(h.ctx);
    expect((await queued()).filter((k) => k === liveCheckKey(due.id))).toHaveLength(1);
  });

  it("never checks a channel set to Off in the background", async () => {
    const off = await channel(null, -10);
    await checkDueChannels(h.ctx);
    expect(await queued()).not.toContain(liveCheckKey(off.id));
  });

  it("skips the channels of a disabled or revoked person", async () => {
    const disabled = await channel(1, -1);
    const revoked = await channel(1, -1);
    await t.db
      .updateTable("users")
      .set({ disabled_at: new Date() })
      .where("id", "=", disabled.userId)
      .execute();
    await t.db
      .updateTable("users")
      .set({ revoked_at: new Date() })
      .where("id", "=", revoked.userId)
      .execute();
    await checkDueChannels(h.ctx);
    expect(await queued()).not.toContain(liveCheckKey(disabled.id));
    expect(await queued()).not.toContain(liveCheckKey(revoked.id));
  });
});

describe("checkLooked", () => {
  /** A channel of `userId`'s, never checked in the background unless `minutes`, last checked `agoMs` ago. */
  async function looked(userId: string, agoMs: number | null, minutes: number | null = null) {
    const { id } = await t.db
      .insertInto("stream_channels")
      .values({
        user_id: userId,
        channel_key: `twitch:l${String(++n)}`,
        site: "twitch",
        name: `l${String(n)}`,
        live_url: `https://www.twitch.tv/l${String(n)}`,
        check_minutes: minutes,
        last_checked_at: agoMs === null ? null : new Date(Date.now() - agoMs),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return id;
  }

  it("checks the person's never-checked channels whose last check is over 5 minutes old", async () => {
    const { userId } = await signedIn(t.db, { username: `lk${String(++n)}` });
    const stale = await looked(userId, LOOK_FRESH_MS + 60_000);
    const never = await looked(userId, null);
    const fresh = await looked(userId, 60_000);
    const rated = await looked(userId, LOOK_FRESH_MS + 60_000, 5);
    const { userId: other } = await signedIn(t.db, { username: `lk${String(++n)}` });
    const theirs = await looked(other, null);
    expect(await checkLooked(h.ctx, userId)).toBe(2);
    const keys = await queued();
    expect(keys).toEqual(expect.arrayContaining([liveCheckKey(stale), liveCheckKey(never)]));
    for (const id of [fresh, rated, theirs]) expect(keys).not.toContain(liveCheckKey(id));
    // Looking again folds into the checks waiting.
    expect(await checkLooked(h.ctx, userId)).toBe(0);
  });

  it("checks only the one channel watched, when it is one", async () => {
    const { userId } = await signedIn(t.db, { username: `lk${String(++n)}` });
    const watched = await looked(userId, null);
    const other = await looked(userId, null);
    expect(await checkLooked(h.ctx, userId, watched)).toBe(1);
    expect(await queued()).not.toContain(liveCheckKey(other));
  });
});
