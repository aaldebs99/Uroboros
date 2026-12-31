import type { Scenario } from "@uroboros/ytdlp/testing";
import { sql, type ControlledTransaction } from "kysely";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SignedIn } from "../../test/auth.ts";
import { cookieFetches, COOKIES_KEY, downloadOf } from "../../test/cookies.ts";
import { eventually } from "../../test/eventually.ts";
import { queuedFetch } from "../../test/fetchJobs.ts";
import { liveJobs } from "../../test/jobs.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import type { Database } from "../db/schema.ts";
import { cancelDownload, dispatchFor, retryDownload } from "../downloads/dispatch.ts";
import { withYes } from "../downloads/ownCopy.ts";
import { useCookies } from "../downloads/withCookies.ts";

/** A yes beside whatever else happens to the same video at that moment (docs/downloads.md "Cookies"). */

let testDb: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let f: ReturnType<typeof cookieFetches>;

beforeAll(async () => {
  testDb = await TestDb.create();
  h = await workerHarness(testDb.db, 3);
  f = cookieFetches(testDb.db, h);
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await h.close();
  await testDb.close();
});

const PRIVATE: Scenario = { steps: [{ stderr: "ERROR: x: Private video\n" }], exitCode: 1 };

const as = (u: SignedIn) => ({ userId: u.userId, role: "member", via: "session" }) as const;
const downloadsOf = (u: SignedIn) =>
  testDb.db
    .selectFrom("downloads")
    .select(["id", "state", "fetch_key", "cookies_ok_at"])
    .where("user_id", "=", u.userId)
    .orderBy("created_at")
    .orderBy("id")
    .execute();
const load = async (id: string) =>
  testDb.db.selectFrom("downloads").selectAll().where("id", "=", id).executeTakeFirstOrThrow();

/** Runs `act` while another transaction, which commits only once `act` waits on it, holds a row. */
async function during(
  first: (tx: ControlledTransaction<Database>) => Promise<unknown>,
  act: () => Promise<unknown>,
): Promise<unknown> {
  const tx = await testDb.db.startTransaction().execute();
  try {
    await first(tx);
    const acting = act().then(
      () => null,
      (err: unknown) => err,
    );
    await eventually(async () => {
      const r = await sql<{ n: string }>`
        SELECT count(*)::text AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
        WHERE NOT l.granted AND a.datname = current_database()`.execute(testDb.db);
      expect(r.rows[0]?.n).toBe("1");
    });
    await tx.commit().execute();
    return await acting;
  } finally {
    if (!tx.isCommitted) await tx.rollback().execute();
  }
}

describe("a video the person already gets another way", () => {
  it("isn't got with their cookies as well when they pasted it again", async () => {
    const u = await f.person();
    await f.failed(u, "rc-again");
    const [failed] = await downloadsOf(u);
    await queuedFetch(testDb.db, "rc-again", [u]);
    const id = failed?.id ?? "";
    await expect(
      useCookies(h.ctx, COOKIES_KEY, u.userId, { kind: "download", id }),
    ).rejects.toThrow("this video is already being downloaded");
    expect(await load(id)).toMatchObject({ state: "failed", cookies_ok_at: null });
  });

  it("isn't retried without them while it is got with them", async () => {
    const u = await f.person();
    await f.failed(u, "rc-mirror");
    await queuedFetch(testDb.db, "rc-mirror", [u]);
    await f.runFetch(u, "rc-mirror", PRIVATE);
    const [first, second] = await downloadsOf(u);
    expect([first?.state, second?.state]).toEqual(["failed", "failed"]);
    await f.yes(u, "rc-mirror");
    await expect(retryDownload(h.ctx, as(u), first?.id ?? "")).rejects.toThrow(
      "this video is already being downloaded",
    );
    expect((await load(first?.id ?? "")).state).toBe("failed");
  });
});

describe("a yes as something else happens", () => {
  it("keeps the job another dispatch adds for it", async () => {
    const u = await f.person();
    await f.failed(u, "rc-dispatch");
    const { download } = h.ctx.queues;
    const remove = download.removeQueued.bind(download);
    // Another of theirs finishes just before the old job goes, and has the next ones dispatched.
    vi.spyOn(download, "removeQueued").mockImplementationOnce(async (key, on) => {
      await dispatchFor(h.ctx, u.userId);
      return remove(key, on);
    });
    await f.yes(u, "rc-dispatch");
    const row = await downloadOf(testDb.db, u.userId, "rc-dispatch");
    expect(row.dispatched_at).not.toBeNull();
    expect((await liveJobs(testDb.db, "download")).map((j) => j.key)).toContain(row.fetch_key);
  });

  it("is cancelled with the fetch it moved to", async () => {
    const u = await f.person();
    await queuedFetch(testDb.db, "rc-cancel", [u]);
    const row = await downloadOf(testDb.db, u.userId, "rc-cancel");
    const own = withYes(row, u.userId);
    await h.queues.download.add("fetch", {} as never, { key: own.fetch_key });
    const err = await during(
      (tx) => tx.updateTable("downloads").set(own).where("id", "=", row.id).execute(),
      () => cancelDownload(h.ctx, as(u), row.id),
    );
    expect(err).toBeNull();
    expect((await load(row.id)).state).toBe("cancelled");
    expect((await liveJobs(testDb.db, "download")).map((j) => j.key)).not.toContain(own.fetch_key);
  });

  it("starts the video once with a Retry of another failed row at that moment, or the link pasted again", async () => {
    const u = await f.person();
    await f.failed(u, "rc-both");
    await queuedFetch(testDb.db, "rc-both", [u]);
    await f.runFetch(u, "rc-both", PRIVATE);
    const [first, second] = await downloadsOf(u);
    const row = await load(second?.id ?? "");
    const own = { ...withYes(row, u.userId), state: "queued" as const };
    const yes = (tx: ControlledTransaction<Database>) =>
      tx.updateTable("downloads").set(own).where("id", "=", row.id).execute();
    const err = await during(yes, () => retryDownload(h.ctx, as(u), first?.id ?? ""));
    expect(err).toMatchObject({ message: "this video is already being downloaded" });
    expect((await load(first?.id ?? "")).state).toBe("failed");
    // As it was before the yes, for the link pasted again.
    await testDb.db
      .updateTable("downloads")
      .set({ state: "failed", fetch_key: row.fetch_key, profile_revision: row.profile_revision })
      .where("id", "=", row.id)
      .execute();
    expect(await during(yes, () => queuedFetch(testDb.db, "rc-both", [u]))).toBeNull();
    expect(await downloadsOf(u)).toHaveLength(2);
  });

  it("stands when Retry comes second, which finds nothing left to retry", async () => {
    const u = await f.person();
    await f.failed(u, "rc-retry");
    const row = await downloadOf(testDb.db, u.userId, "rc-retry");
    const own = { ...withYes(row, u.userId), state: "queued" as const };
    const err = await during(
      (tx) => tx.updateTable("downloads").set(own).where("id", "=", row.id).execute(),
      () => retryDownload(h.ctx, as(u), row.id),
    );
    expect(err).toMatchObject({ message: "only a failed or cancelled download can be retried" });
    expect(await load(row.id)).toMatchObject({ fetch_key: own.fetch_key });
    expect((await load(row.id)).cookies_ok_at).not.toBeNull();
  });
});
