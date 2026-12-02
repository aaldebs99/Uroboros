import { randomUUID } from "node:crypto";
import { ApiErrorBody, Subscription } from "@uroboros/contract";
import type { Insertable } from "kysely";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness, post, seededDefault } from "../../test/downloads.ts";
import { liveJobs } from "../../test/jobs.ts";
import { insertSubscription } from "../../test/listings.ts";
import { download, entry, entrySubscription, stateOf } from "../../test/subscriptionRows.ts";
import { TestDb } from "../../test/testDb.ts";
import type { SubscriptionsTable } from "../db/schema.ts";

let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let alice: SignedIn;
let bob: SignedIn;
let profileId: string;

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
  alice = await signedIn(t.db, { username: "alice-bulk-actions" });
  bob = await signedIn(t.db, { username: "bob-bulk-actions" });
  profileId = (await seededDefault(t.db)).id;
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const sub = (s: SignedIn, title: string, columns: Partial<Insertable<SubscriptionsTable>> = {}) =>
  insertSubscription(t.db, {
    userId: s.userId,
    profileId,
    sourceId: `UC${randomUUID()}`,
    title,
    feeds: [{ name: "Videos", url: `https://www.youtube.com/@${title}/videos` }],
    columns,
  });

const exists = async (id: string) =>
  (await t.db.selectFrom("subscriptions").select("id").where("id", "=", id).executeTakeFirst()) !==
  undefined;

const checks = async () =>
  (await liveJobs(t.db, "automation")).filter((j) => j.name === "check").map((j) => j.key);

describe("POST /api/subscriptions/bulk/delete", () => {
  it("unsubscribes from each: undispatched downloads cancelled, entries kept", async () => {
    const [a, b] = [await sub(alice, "Gone A"), await sub(alice, "Gone B")];
    const rows = [];
    for (const subscriptionId of [a, b]) {
      const of = { userId: alice.userId, subscriptionId, profileId };
      rows.push({
        waiting: await download(t.db, { ...of, dispatchedAt: null }),
        running: await download(t.db, { ...of, dispatchedAt: new Date() }),
        entry: await entry(t.db, of),
      });
    }
    const res = await post(h.app(alice), "/api/subscriptions/bulk/delete", { ids: [a, b] });
    expect(res.status).toBe(204);
    expect([await exists(a), await exists(b)]).toEqual([false, false]);
    for (const r of rows) {
      expect(await stateOf(t.db, r.waiting)).toBe("cancelled");
      expect(await stateOf(t.db, r.running)).toBe("queued");
      expect(await entrySubscription(t.db, r.entry)).toBeNull();
    }
  });

  it("removes none when any id is someone else's", async () => {
    const mine = await sub(alice, "Stays");
    const theirs = await sub(bob, "Bob's");
    const waiting = await download(t.db, {
      userId: alice.userId,
      subscriptionId: mine,
      profileId,
      dispatchedAt: null,
    });
    const res = await post(h.app(alice), "/api/subscriptions/bulk/delete", { ids: [mine, theirs] });
    expect(res.status).toBe(404);
    expect([await exists(mine), await exists(theirs)]).toEqual([true, true]);
    expect(await stateOf(t.db, waiting)).toBe("queued");
  });
});

describe("POST /api/subscriptions/bulk/check", () => {
  it("asks for a full check of each, before any one subscription's route can claim the path", async () => {
    const [a, b] = [await sub(alice, "Check A"), await sub(alice, "Check B")];
    await t.db
      .updateTable("subscriptions")
      .set({ listed_at: new Date() })
      .where("id", "in", [a, b])
      .execute();
    const res = await post(h.app(alice), "/api/subscriptions/bulk/check", { ids: [a, b] });
    expect(res.status).toBe(202);
    expect(
      z
        .array(Subscription)
        .parse(await res.json())
        .map((x) => x.id),
    ).toEqual([a, b]);
    expect(await checks()).toEqual(expect.arrayContaining([`check|${a}`, `check|${b}`]));
    const listedAt = await t.db
      .selectFrom("subscriptions")
      .select("listed_at")
      .where("id", "in", [a, b])
      .execute();
    expect(listedAt.map((r) => r.listed_at)).toEqual([null, null]);
    // Asked again while those wait: the same checks, none added.
    const before = (await checks()).sort();
    expect((await post(h.app(alice), "/api/subscriptions/bulk/check", { ids: [a] })).status).toBe(
      202,
    );
    expect((await checks()).sort()).toEqual(before);
  });

  it("checks none when one is paused, naming it", async () => {
    const on = await sub(alice, "Running");
    await sub(alice, "Resting", { enabled: false }).then(async (off) => {
      const res = await post(h.app(alice), "/api/subscriptions/bulk/check", { ids: [on, off] });
      expect(res.status).toBe(409);
      expect(ApiErrorBody.parse(await res.json()).message).toBe("Resting is paused");
    });
    expect(await checks()).not.toContain(`check|${on}`);
  });

  it("checks none when any id is someone else's", async () => {
    const mine = await sub(alice, "Mine to check");
    const theirs = await sub(bob, "Bob's to check");
    const res = await post(h.app(alice), "/api/subscriptions/bulk/check", { ids: [mine, theirs] });
    expect(res.status).toBe(404);
    expect(await checks()).not.toContain(`check|${mine}`);
  });
});
