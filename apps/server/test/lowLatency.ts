import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { StreamView } from "@uroboros/contract";
import type { Kysely } from "kysely";
import { pino } from "pino";
import { afterAll, beforeAll, expect } from "vitest";
import { createApp } from "../src/api/app.ts";
import type { Database } from "../src/db/schema.ts";
import { createStore, type MediaStore } from "../src/storage/index.ts";
import { asUser, signedIn, type SignedIn } from "./auth.ts";
import { downloadHarness } from "./downloads.ts";
import { linkView, seedStream, type SeedPart } from "./streams.ts";
import { TestDb } from "./testDb.ts";

/**
 * The store as another replica sees it over a shared filesystem: a key it looked for and missed
 * stays missing (an NFS client caches a name that wasn't there, `lookupcache=all`), though the
 * pull's replica stores it a moment later.
 */
/**
 * How long the harness holds a request for a piece or playlist not stored yet: long enough that a
 * request answered at once is told apart from a held one on a loaded runner.
 */
export const HOLD_MS = 1500;

export function rememberingMisses(inner: MediaStore): { store: MediaStore; looked: string[] } {
  const missed = new Set<string>();
  const looked: string[] = [];
  const stat = async (key: string) => {
    looked.push(key);
    if (missed.has(key)) return null;
    const found = await inner.stat(key);
    if (found === null) missed.add(key);
    return found;
  };
  const store = new Proxy(inner, {
    get: (target, prop, receiver) =>
      prop === "stat" ? stat : (Reflect.get(target, prop, receiver) as unknown),
  });
  return { store, looked };
}

/**
 * A database, a store and the app for one file of a live stream's low-latency tests
 * (docs/streams.md "Low latency"), made before and closed after its tests: a held request gives
 * up in a moment here, not the 3 s players get.
 */
export function lowLatencyHarness() {
  const logger = pino({ level: "silent" });
  let t: TestDb;
  let h: Awaited<ReturnType<typeof downloadHarness>>;
  let store: MediaStore;
  let n = 0;
  beforeAll(async () => {
    t = await TestDb.create();
    h = await downloadHarness(t.db);
    store = createStore({
      kind: "filesystem",
      root: await mkdtemp(join(tmpdir(), "uroboros-low-latency-")),
    });
  });
  afterAll(async () => {
    await h.close();
    await t.close();
  });

  /** The app as `s`, over `over` (the store as another replica sees it) or the store itself. */
  const app = (s: SignedIn, over?: MediaStore): OpenAPIHono =>
    asUser(
      createApp(
        {
          db: t.db,
          version: "t",
          logger,
          store: over ?? store,
          downloads: h.ctx,
          streamHoldMs: HOLD_MS,
        },
        { webDist: null },
      ),
      s,
    );
  const send = (s: SignedIn, method: string, path: string, json?: unknown) =>
    app(s).request(path, {
      method,
      headers: { "content-type": "application/json" },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
  return {
    get db(): Kysely<Database> {
      return t.db;
    },
    get store(): MediaStore {
      return store;
    },
    app,
    send,
    user: () => signedIn(t.db, { username: `ll${String(++n)}` }),
    /** A view of `s`'s linked to a stream seeded with `o`. */
    watching: async (s: SignedIn, o: Parameters<typeof seedStream>[2]) => {
      const res = await send(s, "POST", "/api/streams", { url: "https://www.twitch.tv/somebody" });
      expect(res.status).toBe(201);
      const view = StreamView.parse(await res.json());
      const streamId = await seedStream(t.db, store, o);
      await linkView(t.db, view.id, streamId);
      return { viewId: view.id, streamId };
    },
    /** `count` finished parts of 6 s from 0. */
    parts: (count: number): SeedPart[] =>
      Array.from({ length: count }, (_, i) => ({ n: i, period: 0, startS: i * 6, durationS: 6 })),
    lines: async (res: Response) => (await res.text()).split("\n"),
    /** Live pieces stored for `[n, p]`: 0.9 s, those at p = 0 starting on a keyframe. */
    pieces: (streamId: string, at: [number, number][]) =>
      t.db
        .insertInto("stream_partials")
        .values(
          at.map(([pn, p]) => ({
            stream_id: streamId,
            n: pn,
            p,
            duration_s: 0.9,
            independent: p === 0,
            size_bytes: 9,
          })),
        )
        .execute(),
  };
}
