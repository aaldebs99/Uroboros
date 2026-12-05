import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StreamView } from "@uroboros/contract";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { linkView, seedStream } from "../../test/streams.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { DEFAULT_LAYOUT } from "../storage/config.ts";
import { createStore, type MediaStore } from "../storage/index.ts";

/**
 * How many streams one person may watch at once (`UROBOROS_MAX_STREAMS_PER_USER`, docs/streams.md):
 * each holds a pull, which takes bandwidth and storage.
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
    root: await mkdtemp(join(tmpdir(), "uroboros-limit-")),
    layout: DEFAULT_LAYOUT,
  });
});
afterAll(async () => {
  await h.close();
  await t.close();
});

/** The app as `s`, with `most` streams at once for each person. */
const appFor = (s: SignedIn, most: number) => {
  const downloads = { ...h.ctx, limits: { ...h.ctx.limits, maxStreamsPerUser: most } };
  return asUser(
    createApp({ db: t.db, version: "t", logger, store, downloads }, { webDist: null }),
    s,
  );
};
const user = () => signedIn(t.db, { username: `lim${String(++n)}` });
const start = (s: SignedIn, most: number) =>
  appFor(s, most).request("/api/streams", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "https://x.example/v" }),
  });
const view = async (res: Response) => StreamView.parse(await res.json());

describe("streams at once", () => {
  it("takes how many a person may watch from its setting, says it, and tells the web app", async () => {
    const me = await user();
    for (let i = 0; i < 5; i++) expect((await start(me, 5)).status).toBe(201);
    const refused = await start(me, 5);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({
      code: "too_many_requests",
      message: "you can watch 5 streams at once",
    });
    const info: unknown = await (await appFor(me, 5).request("/api/info")).json();
    expect(info).toMatchObject({ maxStreamsPerUser: 5 });
  });

  it("refuses one past the limit (429), and counts one that failed out", async () => {
    const me = await user();
    const first = await view(await start(me, 3));
    await view(await start(me, 3));
    await view(await start(me, 3));
    expect((await start(me, 3)).status).toBe(429);
    await t.db
      .updateTable("stream_views")
      .set({ state: "failed" })
      .where("id", "=", first.id)
      .execute();
    expect((await start(me, 3)).status).toBe(201);
  });

  it("doesn't count a view whose stream stopped", async () => {
    const me = await user();
    for (let i = 0; i < 3; i++) {
      const { id } = await view(await start(me, 3));
      const streamId = await seedStream(t.db, store, { mode: "live", periods: [], parts: [] });
      await linkView(t.db, id, streamId);
      await t.db
        .updateTable("streams")
        .set({ state: "stopped" })
        .where("id", "=", streamId)
        .execute();
    }
    expect((await start(me, 3)).status).toBe(201);
  });
});
