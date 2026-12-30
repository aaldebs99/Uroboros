import { randomUUID } from "node:crypto";
import { TaskEventsPage } from "@uroboros/contract";
import { sql } from "kysely";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { seededDefault } from "../../test/downloads.ts";
import { seedEntry } from "../../test/library.ts";
import { insertSubscription } from "../../test/listings.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import {
  listTaskEvents,
  noteTaskEvent,
  sweepOldTaskEvents,
  TASK_EVENTS_PAGE,
} from "./taskEvents.ts";

/** Admin › Health's Events (docs/health.md "Events"): every automated run, newest first, a week. */

const logger = pino({ level: "silent" });
let t: TestDb;
let root: SignedIn;
let ann: SignedIn;

beforeAll(async () => {
  t = await TestDb.create();
  root = await signedIn(t.db, { username: "teroot", role: "admin" });
  ann = await signedIn(t.db, { username: "teann" });
});
afterAll(async () => {
  await t.close();
});

const deps = () => ({ db: t.db, logger });

const app = (s: SignedIn) =>
  asUser(
    createApp({ db: t.db, version: "0.1.5", replicaId: randomUUID(), logger }, { webDist: null }),
    s,
  );

async function clear() {
  await t.db.deleteFrom("task_events").execute();
}

describe("noting a run", () => {
  it("keeps what the task said, how long it took and whose it was", async () => {
    await clear();
    const subId = await insertSubscription(t.db, {
      userId: ann.userId,
      profileId: (await seededDefault(t.db)).id,
      feeds: [],
      sourceId: "UCnote",
      title: "Ann's channel",
    });
    await noteTaskEvent(deps(), {
      task: "subscription_check",
      outcome: "did_something",
      summary: "Listed 3 videos: 1 queued",
      startedAt: Date.now() - 1500,
      userId: ann.userId,
      subject: "Ann's channel",
      subscriptionId: subId,
    });
    const [e] = (await listTaskEvents(t.db, root.userId)).events;
    expect(e).toMatchObject({
      task: "subscription_check",
      outcome: "did_something",
      summary: "Listed 3 videos: 1 queued",
      detail: null,
      person: { id: ann.userId },
      subject: "Ann's channel",
      // Not the admin's own subscription: nothing to open.
      subscriptionId: null,
    });
    expect(e?.durationMs).toBeGreaterThanOrEqual(1500);
    // Its owner sees it linked.
    expect((await listTaskEvents(t.db, ann.userId)).events[0]?.subscriptionId).toBe(subId);
  });

  it("cuts a long detail, drops a NUL, and never throws", async () => {
    await clear();
    await noteTaskEvent(deps(), {
      task: "storage_cleanup",
      outcome: "failed",
      summary: "Cleaning up storage failed",
      detail: `bad\0${"x".repeat(2000)}`,
    });
    const [e] = (await listTaskEvents(t.db, root.userId)).events;
    expect(e?.detail?.length).toBe(1000);
    expect(e?.detail?.startsWith("badx")).toBe(true);
    // A row the table refuses (no such user) is only logged.
    await expect(
      noteTaskEvent(deps(), {
        task: "retention",
        outcome: "nothing",
        summary: "x",
        userId: randomUUID(),
      }),
    ).resolves.toBeUndefined();
  });

  it("names a subscription as it was once it is deleted", async () => {
    await clear();
    const subId = await insertSubscription(t.db, {
      userId: ann.userId,
      profileId: (await seededDefault(t.db)).id,
      feeds: [],
      sourceId: "UCgone",
      title: "Renamed later",
    });
    await noteTaskEvent(deps(), {
      task: "retention",
      outcome: "did_something",
      summary: "Removed 2 videos past keep-last or watched",
      userId: ann.userId,
      subject: "As it was",
      subscriptionId: subId,
    });
    expect((await listTaskEvents(t.db, root.userId)).events[0]?.subject).toBe("Renamed later");
    await t.db.deleteFrom("subscriptions").where("id", "=", subId).execute();
    expect((await listTaskEvents(t.db, root.userId)).events[0]?.subject).toBe("As it was");
  });

  it("links the video to the viewer's own entry for it", async () => {
    await clear();
    const mine = await seedEntry(t.db, root.userId, { videoId: "teVideo0001", title: "Mine" });
    await noteTaskEvent(deps(), {
      task: "sponsorblock_recheck",
      outcome: "nothing",
      summary: "SponsorBlock's segments are unchanged",
      mediaId: mine.mediaId,
    });
    expect((await listTaskEvents(t.db, root.userId)).events[0]?.video).toEqual({
      title: "Mine",
      entryId: mine.entryId,
    });
    expect((await listTaskEvents(t.db, ann.userId)).events[0]?.video).toEqual({
      title: "Mine",
      entryId: null,
    });
  });
});

describe("listing runs", () => {
  const many = (n: number, task: "storage_cleanup" | "websub", outcome: "nothing" | "failed") =>
    t.db
      .insertInto("task_events")
      .values(
        Array.from({ length: n }, (_, i) => ({
          // All in one instant: the id breaks the tie.
          at: sql<Date>`date_trunc('second', now())`,
          task,
          outcome,
          summary: `${task} ${String(i)}`,
        })),
      )
      .execute();

  it("pages newest first, every row once", async () => {
    await clear();
    await many(TASK_EVENTS_PAGE + 7, "storage_cleanup", "nothing");
    const first = await listTaskEvents(t.db, root.userId);
    expect(first.events).toHaveLength(TASK_EVENTS_PAGE);
    expect(first.nextCursor).not.toBeNull();
    const second = await listTaskEvents(t.db, root.userId, { before: first.nextCursor ?? "" });
    expect(second.events).toHaveLength(7);
    expect(second.nextCursor).toBeNull();
    const ids = [...first.events, ...second.events].map((e) => e.id);
    expect(new Set(ids).size).toBe(TASK_EVENTS_PAGE + 7);
  });

  it("filters by task and by outcome", async () => {
    await clear();
    await many(2, "storage_cleanup", "nothing");
    await many(3, "websub", "failed");
    expect((await listTaskEvents(t.db, root.userId, { task: "websub" })).events).toHaveLength(3);
    expect((await listTaskEvents(t.db, root.userId, { outcome: "nothing" })).events).toHaveLength(
      2,
    );
    expect(
      (await listTaskEvents(t.db, root.userId, { task: "websub", outcome: "nothing" })).events,
    ).toHaveLength(0);
  });

  it("keeps a week", async () => {
    await clear();
    await t.db
      .insertInto("task_events")
      .values([
        {
          at: sql<Date>`now() - interval '8 days'`,
          task: "websub",
          outcome: "nothing",
          summary: "old",
        },
        {
          at: sql<Date>`now() - interval '6 days'`,
          task: "websub",
          outcome: "nothing",
          summary: "new",
        },
      ])
      .execute();
    expect(await sweepOldTaskEvents(t.db)).toBe(1);
    expect((await listTaskEvents(t.db, root.userId)).events.map((e) => e.summary)).toEqual(["new"]);
  });
});

describe("GET /api/admin/task-events", () => {
  it("answers an admin with a page, filtered", async () => {
    await clear();
    await noteTaskEvent(deps(), { task: "websub", outcome: "failed", summary: "refused" });
    await noteTaskEvent(deps(), { task: "retention", outcome: "nothing", summary: "none" });
    const res = await app(root).request("/api/admin/task-events?task=websub");
    expect(res.status).toBe(200);
    const page = TaskEventsPage.parse(await res.json());
    expect(page.events.map((e) => e.summary)).toEqual(["refused"]);
  });

  it("refuses everyone else, and a cursor it didn't make", async () => {
    expect((await app(ann).request("/api/admin/task-events")).status).toBe(403);
    expect((await app(root).request("/api/admin/task-events?before=nope")).status).toBe(400);
    const cursor = (parts: string[]) =>
      `/api/admin/task-events?before=${Buffer.from(JSON.stringify(parts)).toString("base64url")}`;
    // A part JavaScript reads but Postgres wouldn't: an id that isn't one, a time it won't cast.
    expect((await app(root).request(cursor(["2026-01-01", "x"]))).status).toBe(400);
    expect((await app(root).request(cursor(["1", randomUUID()]))).status).toBe(400);
    expect((await app(root).request("/api/admin/task-events?task=nope")).status).toBe(400);
  });
});
