import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { StreamView } from "@uroboros/contract";
import { sql } from "kysely";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { linkView, seedStream, type SeedPart } from "../../test/streams.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { createStore, type MediaStore } from "../storage/index.ts";
import { partialKey } from "./keys.ts";

/**
 * A live stream at low latency (docs/streams.md "Low latency"): its pieces listed as they come,
 * a player's playlist request held until the next is stored, and the pieces served.
 */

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

const app = (s: SignedIn): OpenAPIHono =>
  asUser(
    createApp(
      // A held playlist request gives up in a moment here, not the 3 s players get.
      { db: t.db, version: "t", logger, store, downloads: h.ctx, streamHoldMs: 600 },
      { webDist: null },
    ),
    s,
  );
const user = () => signedIn(t.db, { username: `ll${String(++n)}` });
/**
 * The store as another replica sees it over a shared filesystem: a key it looked for and missed
 * stays missing (an NFS client caches a name that wasn't there, `lookupcache=all`), though the
 * pull's replica stores it a moment later.
 */
function rememberingMisses(inner: MediaStore): { store: MediaStore; looked: string[] } {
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
/** As `app`, over `other`: the store as another replica sees it. */
const appOver = (s: SignedIn, other: MediaStore): OpenAPIHono =>
  asUser(
    createApp(
      { db: t.db, version: "t", logger, store: other, downloads: h.ctx, streamHoldMs: 600 },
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

/** A view of `s`'s linked to a stream seeded with `o`. */
async function watching(s: SignedIn, o: Parameters<typeof seedStream>[2]) {
  const res = await send(s, "POST", "/api/streams", { url: "https://www.twitch.tv/somebody" });
  expect(res.status).toBe(201);
  const view = StreamView.parse(await res.json());
  const streamId = await seedStream(t.db, store, o);
  await linkView(t.db, view.id, streamId);
  return { viewId: view.id, streamId };
}

const parts = (count: number): SeedPart[] =>
  Array.from({ length: count }, (_, i) => ({ n: i, period: 0, startS: i * 6, durationS: 6 }));
const lines = async (res: Response) => (await res.text()).split("\n");
/** Live pieces stored for `[n, p]`: 0.9 s, those at p = 0 starting on a keyframe. */
const pieces = (streamId: string, at: [number, number][]) =>
  t.db
    .insertInto("stream_partials")
    .values(
      at.map(([n, p]) => ({
        stream_id: streamId,
        n,
        p,
        duration_s: 0.9,
        independent: p === 0,
        size_bytes: 9,
      })),
    )
    .execute();

describe("a live stream at low latency", () => {
  it("lists a live stream's pieces at low latency, as they come, and only there", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [
      [2, 0],
      [2, 1],
      [3, 0],
      [3, 1],
    ]);
    const master = await lines(
      await send(me, "GET", `/api/streams/${viewId}/master.m3u8?latency=low`),
    );
    expect(master).toContain("index.m3u8?latency=low");
    const low = await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8?latency=low`));
    // Too few pieces yet to say how they come: 3 s behind the newest.
    expect(low).toContain("#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=3.000");
    expect(
      low.filter((l) => l.startsWith("#EXT-X-PART:")).map((l) => /part-[\d.]+m4s/.exec(l)?.[0]),
    ).toEqual(["part-2.0.m4s", "part-2.1.m4s", "part-3.0.m4s", "part-3.1.m4s"]);
    // The part being filled comes last, after the last finished one, and its next piece is hinted.
    expect(low.slice(-3)).toEqual([
      '#EXT-X-PART:DURATION=0.900000,URI="part-3.1.m4s"',
      '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="part-3.2.m4s"',
      "",
    ]);
    const normal = await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8`));
    expect(normal.some((l) => l.startsWith("#EXT-X-PART"))).toBe(false);
    expect(await lines(await send(me, "GET", `/api/streams/${viewId}/master.m3u8`))).toContain(
      "index.m3u8",
    );
  });

  it("holds a low-latency playlist request until the piece it asks for is stored", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const asked = send(
      me,
      "GET",
      `/api/streams/${viewId}/index.m3u8?latency=low&_HLS_msn=3&_HLS_part=1`,
    );
    await new Promise((r) => setTimeout(r, 100));
    await pieces(streamId, [[3, 1]]);
    const res = await asked;
    expect(res.status).toBe(200);
    expect(await lines(res)).toContain('#EXT-X-PART:DURATION=0.900000,URI="part-3.1.m4s"');
  });

  it("answers a held request with the playlist as it stands once its time is up", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const began = Date.now();
    const res = await send(
      me,
      "GET",
      `/api/streams/${viewId}/index.m3u8?latency=low&_HLS_msn=3&_HLS_part=4`,
    );
    expect(res.status).toBe(200);
    expect(Date.now() - began).toBeGreaterThanOrEqual(500);
    expect((await lines(res)).slice(-3, -1)).toEqual([
      '#EXT-X-PART:DURATION=0.900000,URI="part-3.0.m4s",INDEPENDENT=YES',
      '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="part-3.1.m4s"',
    ]);
  });

  it("refuses a held request for a part more than two past the newest (400)", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const res = await send(
      me,
      "GET",
      `/api/streams/${viewId}/index.m3u8?latency=low&_HLS_msn=6&_HLS_part=0`,
    );
    expect(res.status).toBe(400);
  });

  it("serves a piece as the low-latency playlist names it, unchanging", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await store.putBytes(partialKey(streamId, 3, 0), Buffer.from("piece-3-0"), "video/mp4");
    await pieces(streamId, [[3, 0]]);
    const res = await send(me, "GET", `/api/streams/${viewId}/part-3.0.m4s`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(await res.text()).toBe("piece-3-0");
  });

  it("holds a request for the hinted piece until it is stored, then serves it", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const asked = send(me, "GET", `/api/streams/${viewId}/part-3.1.m4s`);
    await new Promise((r) => setTimeout(r, 100));
    await store.putBytes(partialKey(streamId, 3, 1), Buffer.from("piece-3-1"), "video/mp4");
    await pieces(streamId, [[3, 1]]);
    const res = await asked;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("piece-3-1");
  });

  it("answers 404 for a hinted piece that never came, once its time is up", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const from = Date.now();
    expect((await send(me, "GET", `/api/streams/${viewId}/part-3.1.m4s`)).status).toBe(404);
    expect(Date.now() - from).toBeGreaterThanOrEqual(500);
  });

  it("answers 404 at once for a piece no playlist could hint", async () => {
    const me = await user();
    const { viewId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    const from = Date.now();
    expect((await send(me, "GET", `/api/streams/${viewId}/part-9.0.m4s`)).status).toBe(404);
    expect((await send(me, "GET", `/api/streams/${viewId}/part-1.0.m4s`)).status).toBe(404);
    expect(Date.now() - from).toBeLessThan(400);
  });

  it("looks for a piece's file only once its row says it is stored: another replica would miss it", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    await pieces(streamId, [[3, 0]]);
    const other = rememberingMisses(store);
    const get = (file: string) =>
      appOver(me, other.store).request(`/api/streams/${viewId}/${file}`);
    // The hinted piece, held, then stored by the pull's replica.
    const asked = get("part-3.1.m4s");
    await new Promise((r) => setTimeout(r, 100));
    await store.putBytes(partialKey(streamId, 3, 1), Buffer.from("piece-3-1"), "video/mp4");
    await pieces(streamId, [[3, 1]]);
    expect((await asked).status).toBe(200);
    // hls.js asks for it once its playlist lists it.
    expect(await (await get("part-3.1.m4s")).text()).toBe("piece-3-1");
    // One asked for too far ahead, then stored: no file looked for until it was.
    expect((await get("part-9.0.m4s")).status).toBe(404);
    await store.putBytes(partialKey(streamId, 9, 0), Buffer.from("piece-9-0"), "video/mp4");
    await pieces(streamId, [[9, 0]]);
    expect((await get("part-9.0.m4s")).status).toBe(200);
    expect(other.looked.filter((k) => k === partialKey(streamId, 9, 0))).toHaveLength(1);
  });

  it("gives Apple's player its own playlist, played at least three part targets behind", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    // A source of 1 s segments: a piece a second, a burst each.
    await t.db
      .insertInto("stream_partials")
      .values(
        Array.from({ length: 12 }, (_, i) => ({
          stream_id: streamId,
          n: 3 + Math.floor(i / 4),
          p: i % 4,
          duration_s: 0.9,
          independent: i % 4 === 0,
          size_bytes: 9,
          stored_at: new Date(1_000_000 + i * 1000),
        })),
      )
      .execute();
    const master = await lines(
      await send(me, "GET", `/api/streams/${viewId}/master.m3u8?latency=low&player=native`),
    );
    expect(master).toContain("index.m3u8?latency=low&player=native&holdBack=3.000");
    const holdBack = async (query: string) =>
      (await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8?${query}`))).find((l) =>
        l.startsWith("#EXT-X-SERVER-CONTROL"),
      );
    expect(await holdBack("latency=low")).toContain("PART-HOLD-BACK=2.000");
    expect(await holdBack("latency=low&player=native")).toContain("PART-HOLD-BACK=3.000");
  });

  it("fixes Apple's hold-back for a playback in the URL its master names, whatever comes later", async () => {
    // Apple's player stops for good on a playlist whose PART-HOLD-BACK changes (CoreMedia -12642).
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    const master = async () =>
      (
        await lines(
          await send(me, "GET", `/api/streams/${viewId}/master.m3u8?latency=low&player=native`),
        )
      ).find((l) => l.startsWith("index.m3u8"));
    // No bursts yet: 6 s, which a source of 5 s segments needs.
    expect(await master()).toBe("index.m3u8?latency=low&player=native&holdBack=6.000");
    // A source of 3 s segments: a burst every 3 s.
    await t.db
      .insertInto("stream_partials")
      .values(
        Array.from({ length: 6 }, (_, i) => ({
          stream_id: streamId,
          n: 3,
          p: i,
          duration_s: 0.9,
          independent: i === 0,
          size_bytes: 9,
          stored_at: new Date(1_000_000 + i * 3000),
        })),
      )
      .execute();
    const named = await master();
    expect(named).toBe("index.m3u8?latency=low&player=native&holdBack=4.000");
    // Bursts every second from then on would play it 3 s behind, but not this playback.
    await t.db
      .insertInto("stream_partials")
      .values(
        Array.from({ length: 30 }, (_, i) => ({
          stream_id: streamId,
          n: 4,
          p: i,
          duration_s: 0.9,
          independent: i === 0,
          size_bytes: 9,
          stored_at: new Date(1_020_000 + i * 1000),
        })),
      )
      .execute();
    const serverControl = async (url: string) =>
      (await lines(await send(me, "GET", `/api/streams/${viewId}/${url}`))).find((l) =>
        l.startsWith("#EXT-X-SERVER-CONTROL"),
      );
    expect(await serverControl(named ?? "")).toContain("PART-HOLD-BACK=4.000");
    expect(await master()).toBe("index.m3u8?latency=low&player=native&holdBack=3.000");
    const under = await send(
      me,
      "GET",
      `/api/streams/${viewId}/index.m3u8?latency=low&player=native&holdBack=2`,
    );
    expect(under.status).toBe(400);
  });

  it("dates each part from its period's start, the same however many parts have left", async () => {
    const me = await user();
    const { viewId, streamId } = await watching(me, {
      mode: "live",
      periods: [{ period: 0, startS: 0, firstN: 0 }],
      parts: parts(3),
    });
    const began = new Date("2026-12-07T10:00:00.000Z");
    // When the pull opened it: a column no write but the pull's own may set.
    await sql`update stream_periods set created_at = ${began} where stream_id = ${streamId}`.execute(
      t.db,
    );
    const dates = async () =>
      (await lines(await send(me, "GET", `/api/streams/${viewId}/index.m3u8`)))
        .filter((l) => l.startsWith("#EXT-X-PROGRAM-DATE-TIME:"))
        .map((l) => l.slice("#EXT-X-PROGRAM-DATE-TIME:".length));
    expect(await dates()).toEqual([
      "2026-12-07T10:00:00.000Z",
      "2026-12-07T10:00:06.000Z",
      "2026-12-07T10:00:12.000Z",
    ]);
    // The oldest part leaves the window, and later its row.
    await t.db
      .deleteFrom("stream_segments")
      .where("stream_id", "=", streamId)
      .where("n", "=", 0)
      .execute();
    expect(await dates()).toEqual(["2026-12-07T10:00:06.000Z", "2026-12-07T10:00:12.000Z"]);
  });
});
