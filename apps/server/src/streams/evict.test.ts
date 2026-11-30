import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedStream, type SeedPart } from "../../test/streams.ts";
import { TestDb } from "../../test/testDb.ts";
import { DEFAULT_LAYOUT } from "../storage/config.ts";
import { createStore, type MediaStore } from "../storage/index.ts";
import { dropPeriodsBefore, markOverLimit, sweepEvicted, sweepPieces } from "./evict.ts";
import { initKey, partialKey, segmentKey } from "./keys.ts";

/** A live stream's replay window, and the parts it drops (docs/streams.md). */

let t: TestDb;
let store: MediaStore;

beforeAll(async () => {
  t = await TestDb.create();
  store = createStore({
    kind: "filesystem",
    root: await mkdtemp(join(tmpdir(), "uroboros-evict-")),
    layout: DEFAULT_LAYOUT,
  });
});
afterAll(async () => {
  await t.close();
});

/** Parts n = from…from+count-1 of `period`, each stored as `seg-N` (5 bytes, 6 for n ≥ 10). */
const parts = (count: number, period = 0, from = 0): SeedPart[] =>
  Array.from({ length: count }, (_, i) => ({
    n: from + i,
    period,
    startS: (from + i) * 6,
    durationS: 6,
  }));

const kept = async (streamId: string) =>
  (
    await t.db
      .selectFrom("stream_segments")
      .select("n")
      .where("stream_id", "=", streamId)
      .where("evicted_at", "is", null)
      .orderBy("n")
      .execute()
  ).map((r) => r.n);

const rows = async (streamId: string) =>
  (
    await t.db
      .selectFrom("stream_segments")
      .select("n")
      .where("stream_id", "=", streamId)
      .orderBy("n")
      .execute()
  ).map((r) => r.n);

/** Marks every evicted part of the stream as dropped `secondsAgo` ago. */
const age = (streamId: string, secondsAgo: number) =>
  t.db
    .updateTable("stream_segments")
    .set({ evicted_at: sql<Date>`now() - make_interval(secs => ${secondsAgo})` })
    .where("stream_id", "=", streamId)
    .where("evicted_at", "is not", null)
    .execute();

describe("markOverLimit", () => {
  it("drops the oldest parts while the window is over its size, newest kept", async () => {
    const id = await seedStream(t.db, store, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(8),
    });
    // Each part is 5 bytes: 20 bytes keep the newest four.
    await markOverLimit(t.db, id, 20);
    expect(await kept(id)).toEqual([4, 5, 6, 7]);
  });

  it("always keeps three parts, however small the limit", async () => {
    const id = await seedStream(t.db, store, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(5),
    });
    await markOverLimit(t.db, id, 0);
    expect(await kept(id)).toEqual([2, 3, 4]);
  });
});

describe("sweepEvicted", () => {
  it("deletes a dropped part a minute after, file and row, not before", async () => {
    const id = await seedStream(t.db, store, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(5),
    });
    await markOverLimit(t.db, id, 0);
    await sweepEvicted(t.db, store, id, 60_000);
    expect(await rows(id)).toEqual([0, 1, 2, 3, 4]);
    await age(id, 61);
    await sweepEvicted(t.db, store, id, 60_000);
    expect(await rows(id)).toEqual([2, 3, 4]);
    expect(await store.stat(segmentKey(id, 0))).toBeNull();
    expect(await store.stat(segmentKey(id, 2))).not.toBeNull();
  });

  it("deletes an init no kept part uses any more, never the newest period's", async () => {
    const id = await seedStream(t.db, store, {
      mode: "live",
      periods: [
        { period: 0, startS: 0, firstN: 0 },
        { period: 1, startS: 12, firstN: 2 },
      ],
      parts: [...parts(2, 0), ...parts(3, 1, 2)],
    });
    await markOverLimit(t.db, id, 0);
    await age(id, 61);
    await sweepEvicted(t.db, store, id, 60_000);
    expect(await store.stat(initKey(id, 0))).toBeNull();
    expect(await store.stat(initKey(id, 1))).not.toBeNull();
  });

  it("trashes a part whose file won't delete, and forgets its row", async () => {
    const id = await seedStream(t.db, store, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(4),
    });
    await markOverLimit(t.db, id, 0);
    await age(id, 61);
    const failing: MediaStore = {
      ...store,
      delete: () => Promise.reject(new Error("the store is down")),
    };
    await sweepEvicted(t.db, failing, id, 60_000);
    expect(await rows(id)).toEqual([1, 2, 3]);
    const trash = await t.db.selectFrom("storage_trash").select("key").execute();
    expect(trash.map((r) => r.key)).toContain(segmentKey(id, 0));
  });
});

describe("dropPeriodsBefore", () => {
  it("deletes the pieces of parts 3 behind the newest, a minute after they were stored", async () => {
    // A low-latency playlist lists pieces of its last few parts alone; a player a little behind
    // may still ask for one it listed a moment ago.
    const id = await seedStream(t.db, store, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(6),
    });
    const piece = async (n: number, minutesAgo: number) => {
      await store.putBytes(partialKey(id, n, 0), Buffer.from(`part-${String(n)}`), "video/mp4");
      await t.db
        .insertInto("stream_partials")
        .values({
          stream_id: id,
          n,
          p: 0,
          duration_s: 1,
          independent: true,
          size_bytes: 6,
          stored_at: sql<Date>`now() - make_interval(mins => ${minutesAgo})`,
        })
        .execute();
    };
    await piece(1, 5);
    await piece(2, 5);
    await piece(3, 5);
    await piece(0, 0);
    await sweepPieces(t.db, store, id, 60_000);
    const left = await t.db
      .selectFrom("stream_partials")
      .select("n")
      .where("stream_id", "=", id)
      .orderBy("n")
      .execute();
    // Newest finished part 5: 1 and 2 go; 3 is still listed; 0 was stored just now.
    expect(left.map((r) => r.n)).toEqual([0, 3]);
    expect(await store.stat(partialKey(id, 1, 0))).toBeNull();
    expect(await store.stat(partialKey(id, 3, 0))).not.toBeNull();
  });

  it("drops every part of a video on demand's earlier periods after a jump", async () => {
    const id = await seedStream(t.db, store, {
      mode: "on_demand",
      periods: [
        { period: 0, startS: 0, firstN: 0 },
        { period: 1, kind: "jump", startS: 1800, firstN: 3 },
      ],
      parts: [...parts(3, 0), { n: 3, period: 1, startS: 1800, durationS: 6 }],
    });
    await dropPeriodsBefore(t.db, id, 1);
    expect(await kept(id)).toEqual([3]);
  });
});
