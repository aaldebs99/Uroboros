import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBus } from "../../test/bus.ts";
import { seedStream } from "../../test/streams.ts";
import { TestDb } from "../../test/testDb.ts";
import { notify, type PgBus } from "../db/notifications.ts";
import { DEFAULT_LAYOUT } from "../storage/config.ts";
import { createStore, type MediaStore } from "../storage/index.ts";
import { createStreamBus, type StreamBus, waitForStored } from "./bus.ts";

/**
 * A live stream's stored parts and pieces heard across replicas (docs/streams.md "Low latency"):
 * what a held playlist request waits on.
 */

const logger = pino({ level: "silent" });
let t: TestDb;
let store: MediaStore;
let pg: PgBus;
let bus: StreamBus;

beforeAll(async () => {
  t = await TestDb.create();
  store = createStore({
    kind: "filesystem",
    root: await mkdtemp(join(tmpdir(), "uroboros-stream-bus-")),
    layout: DEFAULT_LAYOUT,
  });
  pg = testBus(t);
  bus = createStreamBus(pg, logger);
  await bus.ready;
});
afterAll(async () => {
  bus.close();
  await pg.close();
  await t.close();
});

/** A live stream with parts 0–2 finished. */
const stream = () =>
  seedStream(t.db, store, {
    mode: "live",
    periods: [{ period: 0, startS: 0, firstN: 0 }],
    parts: [0, 1, 2].map((n) => ({ n, period: 0, startS: n * 6, durationS: 6 })),
  });

const storePiece = (streamId: string, n: number, p: number) =>
  t.db
    .insertInto("stream_partials")
    .values({ stream_id: streamId, n, p, duration_s: 0.9, independent: p === 0, size_bytes: 9 })
    .execute();

describe("waitForStored", () => {
  it("answers at once for a piece or part already stored, or anything after it", async () => {
    const id = await stream();
    await storePiece(id, 3, 1);
    const wait = (msn: number, part: number | null) =>
      waitForStored({ db: t.db, bus, streamId: id, msn, part, timeoutMs: 1000 });
    expect(await wait(3, 1)).toBe(true);
    expect(await wait(3, 0)).toBe(true);
    // Part 2 is finished; anything of part 3 means part 2's last piece is behind it too.
    expect(await wait(2, null)).toBe(true);
    expect(await wait(2, 7)).toBe(true);
  });

  it("wakes as soon as another replica says the piece it waits for is stored", async () => {
    const id = await stream();
    const began = Date.now();
    const waiting = waitForStored({
      db: t.db,
      bus,
      streamId: id,
      msn: 3,
      part: 0,
      timeoutMs: 5000,
      // Its own looks would come far too late: only being told answers in time.
      pollMs: 60_000,
    });
    await storePiece(id, 3, 0);
    await notify(t.db, "uroboros_streams", JSON.stringify({ stored: id, n: 3, p: 0 }));
    expect(await waiting).toBe(true);
    expect(Date.now() - began).toBeLessThan(2000);
  });

  it("notices a stored piece by looking, with no bus or no message", async () => {
    const id = await stream();
    const waiting = waitForStored({
      db: t.db,
      bus: undefined,
      streamId: id,
      msn: 3,
      part: 0,
      timeoutMs: 5000,
      pollMs: 50,
    });
    await storePiece(id, 3, 0);
    expect(await waiting).toBe(true);
  });

  it("gives up after its time, or when the request goes away", async () => {
    const id = await stream();
    const o = { db: t.db, bus, streamId: id, msn: 3, part: 0 };
    expect(await waitForStored({ ...o, timeoutMs: 100 })).toBe(false);
    const gone = new AbortController();
    const waiting = waitForStored({ ...o, timeoutMs: 5000, signal: gone.signal });
    gone.abort();
    expect(await waiting).toBe(false);
  });
});
