import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { liveJobs } from "../../test/jobs.ts";
import { linkView, seedStream } from "../../test/streams.ts";
import { TestDb } from "../../test/testDb.ts";
import type { StreamRowState } from "../db/streamsSchema.ts";
import { DEFAULT_LAYOUT } from "../storage/config.ts";
import { createStore, type MediaStore } from "../storage/index.ts";
import { createCheck } from "./checks.ts";
import { reconcileStreams } from "./duties.ts";
import { segmentKey, streamPrefix } from "./keys.ts";
import { createView } from "./views.ts";

/** The leader's streams duty (docs/streams.md). */

let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let store: MediaStore;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
  store = createStore({
    kind: "filesystem",
    root: await mkdtemp(join(tmpdir(), "uroboros-stream-duty-")),
    layout: DEFAULT_LAYOUT,
  });
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const reconcile = () => reconcileStreams(h.ctx, store);

/** A stream in `state` made 5 minutes ago, with one part, and a view of it (watched or not). */
async function stream(state: StreamRowState, watched: boolean) {
  const me = await signedIn(t.db, { username: `sd${String(++n)}` });
  const viewId = await createView(t.db, me.userId, "https://video.example/x", "720");
  const id = await seedStream(t.db, store, {
    mode: "live",
    state,
    periods: [{ period: 0, startS: 0, firstN: 0 }],
    parts: [{ n: 0, period: 0, startS: 0, durationS: 6 }],
  });
  await linkView(t.db, viewId, id);
  await sql`UPDATE streams SET created_at = now() - interval '5 minutes' WHERE id = ${id}`.execute(
    t.db,
  );
  if (!watched) {
    await t.db
      .updateTable("stream_view_live")
      .set({ alive_until: new Date(0) })
      .where("view_id", "=", viewId)
      .execute();
  }
  return { id, viewId };
}

const stateOf = async (id: string) =>
  (await t.db.selectFrom("streams").select("state").where("id", "=", id).executeTakeFirst())?.state;

describe("reconcileStreams", () => {
  it("gives a watched stream whose pull went missing its job back", async () => {
    const { id } = await stream("running", true);
    await reconcile();
    expect(await liveJobs(t.db, "stream")).toContainEqual(
      expect.objectContaining({ data: { streamId: id } }),
    );
    expect(await stateOf(id)).toBe("running");
  });

  it("stops a stream nobody watches whose pull went missing, and deletes its parts", async () => {
    const { id } = await stream("running", false);
    await reconcile();
    expect(await stateOf(id)).toBe("stopped");
    expect(await store.stat(segmentKey(id, 0))).toBeNull();
  });

  it("stops an ended stream once nobody watches its replay, keeping a watched one", async () => {
    const left = await stream("ended", false);
    const watched = await stream("ended", true);
    await reconcile();
    expect(await stateOf(left.id)).toBe("stopped");
    expect(await stateOf(watched.id)).toBe("ended");
  });

  it("fails a view whose probe went missing as lost, leaving a young one probing", async () => {
    const me = await signedIn(t.db, { username: `sd${String(++n)}` });
    const old = await createView(t.db, me.userId, "https://video.example/old", "720");
    const young = await createView(t.db, me.userId, "https://video.example/young", "720");
    await sql`UPDATE stream_views SET created_at = now() - interval '5 minutes' WHERE id = ${old}`.execute(
      t.db,
    );
    await reconcile();
    const views = await t.db
      .selectFrom("stream_views")
      .select(["id", "state", "error_kind"])
      .where("id", "in", [old, young])
      .execute();
    expect(views.find((v) => v.id === old)).toMatchObject({ state: "failed", error_kind: "lost" });
    expect(views.find((v) => v.id === young)).toMatchObject({ state: "probing" });
  });

  it("forgets streams stopped an hour ago, trashing their folder, and day-old views nobody watches", async () => {
    const gone = await stream("stopped", false);
    await sql`UPDATE streams SET stopped_at = now() - interval '61 minutes' WHERE id = ${gone.id}`.execute(
      t.db,
    );
    await sql`UPDATE stream_views SET created_at = now() - interval '25 hours' WHERE id = ${gone.viewId}`.execute(
      t.db,
    );
    await reconcile();
    expect(await stateOf(gone.id)).toBeUndefined();
    const trash = await t.db.selectFrom("storage_trash").select("key").execute();
    expect(trash.map((r) => r.key)).toContain(streamPrefix(gone.id));
    expect(
      await t.db
        .selectFrom("stream_views")
        .select("id")
        .where("id", "=", gone.viewId)
        .executeTakeFirst(),
    ).toBeUndefined();
  });

  it("fails a link's check whose probe went missing as lost, and forgets checks after an hour", async () => {
    const me = await signedIn(t.db, { username: `sd${String(++n)}` });
    const ask = () =>
      createCheck(t.db, me.userId, {
        url: "https://www.twitch.tv/x",
        quality: "best",
        videoCodecs: [],
      });
    const [lost, young, old] = [await ask(), await ask(), await ask()];
    await sql`UPDATE stream_checks SET created_at = now() - interval '3 minutes' WHERE id = ${lost}`.execute(
      t.db,
    );
    await sql`UPDATE stream_checks SET created_at = now() - interval '61 minutes' WHERE id = ${old}`.execute(
      t.db,
    );
    await reconcile();
    const rows = await t.db
      .selectFrom("stream_checks")
      .select(["id", "outcome", "error_kind"])
      .where("user_id", "=", me.userId)
      .execute();
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === lost)).toMatchObject({
      outcome: "failed",
      error_kind: "lost",
    });
    expect(rows.find((r) => r.id === young)).toMatchObject({ outcome: null });
  });
});
