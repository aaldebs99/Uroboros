import { randomUUID } from "node:crypto";
import { ApiErrorBody, Subscription, type SubscriptionFilters } from "@uroboros/contract";
import type { Insertable } from "kysely";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness, post, seededDefault } from "../../test/downloads.ts";
import { insertSubscription, storedNextCheck } from "../../test/listings.ts";
import { item, outcomes } from "../../test/subscriptionRows.ts";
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
  alice = await signedIn(t.db, { username: "alice-bulk-edit" });
  bob = await signedIn(t.db, { username: "bob-bulk-edit" });
  profileId = (await seededDefault(t.db)).id;
});
afterAll(async () => {
  await h.close();
  await t.close();
});

/** One of `s`'s subscriptions, checked every 6 hours, with any other columns. */
const sub = (s: SignedIn, title: string, columns: Partial<Insertable<SubscriptionsTable>> = {}) =>
  insertSubscription(t.db, {
    userId: s.userId,
    profileId,
    sourceId: `UC${randomUUID()}`,
    title,
    feeds: [{ name: "Videos", url: `https://www.youtube.com/@${title}/videos` }],
    columns: { next_check_at: new Date(Date.now() + 3_600_000), ...columns },
  });

const edit = (s: SignedIn, items: unknown) =>
  post(h.app(s), "/api/subscriptions/bulk/edit", { items });

const listed = async (s: SignedIn) => {
  const res = await h.app(s).request("/api/subscriptions");
  return new Map(
    z
      .array(Subscription)
      .parse(await res.json())
      .map((x) => [x.id, x]),
  );
};

const filters = (over: Partial<SubscriptionFilters>): SubscriptionFilters => ({
  titleInclude: null,
  titleExclude: null,
  minDuration: null,
  maxDuration: null,
  uploadedAfter: null,
  excludeShorts: false,
  excludeLive: false,
  ...over,
});

describe("POST /api/subscriptions/bulk/edit", () => {
  it("gives each subscription its own patch, leaving whatever its patch doesn't name", async () => {
    const a = await sub(alice, "Blender", { title_include: "dragon", min_duration_s: 60 });
    const b = await sub(alice, "Nasa", {
      title_exclude: "trailer",
      max_duration_s: 600,
      notify: false,
    });
    const res = await edit(alice, [
      {
        id: a,
        patch: { filters: filters({ titleInclude: "dragon", minDuration: 60, excludeLive: true }) },
      },
      {
        id: b,
        patch: {
          filters: filters({ titleExclude: "trailer", maxDuration: 600, excludeLive: true }),
        },
      },
    ]);
    expect(res.status).toBe(200);
    const body = z.array(Subscription).parse(await res.json());
    expect(body.map((x) => x.id)).toEqual([a, b]);
    const after = await listed(alice);
    expect(after.get(a)?.filters).toEqual(
      filters({ titleInclude: "dragon", minDuration: 60, excludeLive: true }),
    );
    expect(after.get(b)?.filters).toEqual(
      filters({ titleExclude: "trailer", maxDuration: 600, excludeLive: true }),
    );
    expect([after.get(a)?.notify, after.get(b)?.notify]).toEqual([true, false]);
    expect(after.get(a)?.schedule).toEqual({ kind: "interval", minutes: 360 });
  });

  it("changes nothing when one item's change is refused, and names that subscription", async () => {
    const a = await sub(alice, "Kept", { min_duration_s: 60 });
    const b = await sub(alice, "Broken");
    await item(t.db, a, "v1", "filtered");
    const res = await edit(alice, [
      { id: a, patch: { filters: filters({ minDuration: 120 }), notify: false } },
      { id: b, patch: { filters: filters({ titleInclude: "(" }) } },
    ]);
    expect(res.status).toBe(400);
    expect(ApiErrorBody.parse(await res.json()).message).toMatch(/^Broken: not a valid pattern/);
    const after = await listed(alice);
    expect(after.get(a)?.filters.minDuration).toBe(60);
    expect(after.get(a)?.notify).toBe(true);
    // The new filters would have sent what the old held back to waiting: rolled back too.
    expect(await outcomes(t.db, a)).toEqual(["filtered"]);
  });

  it("refuses a schedule under the deployment's minimum for any of them", async () => {
    const a = await sub(alice, "Often");
    const res = await edit(alice, [
      { id: a, patch: { notify: false, schedule: { kind: "interval", minutes: 5 } } },
    ]);
    expect(res.status).toBe(400);
    expect((await listed(alice)).get(a)?.notify).toBe(true);
  });

  it("refuses the whole request when any id is someone else's or no subscription's", async () => {
    const mine = await sub(alice, "Mine");
    const theirs = await sub(bob, "Theirs");
    for (const other of [theirs, randomUUID()]) {
      const res = await edit(alice, [
        { id: mine, patch: { notify: false } },
        { id: other, patch: { notify: false } },
      ]);
      expect(res.status).toBe(404);
    }
    expect((await listed(alice)).get(mine)?.notify).toBe(true);
    expect((await listed(bob)).get(theirs)?.notify).toBe(true);
  });

  it("refuses a body that repeats an id, names none, or asks nothing", async () => {
    const a = await sub(alice, "Shape");
    for (const items of [
      [
        { id: a, patch: { notify: false } },
        { id: a, patch: { notify: true } },
      ],
      [],
      [{ id: a, patch: {} }],
    ]) {
      expect((await edit(alice, items)).status, JSON.stringify(items)).toBe(400);
    }
  });

  it("pauses several at once, with no next check, and resumes them with one", async () => {
    const [a, b] = [await sub(alice, "One"), await sub(alice, "Two")];
    const pause = await edit(alice, [
      { id: a, patch: { enabled: false } },
      { id: b, patch: { enabled: false } },
    ]);
    expect(pause.status).toBe(200);
    expect([await storedNextCheck(t.db, a), await storedNextCheck(t.db, b)]).toEqual([null, null]);
    await edit(alice, [
      { id: a, patch: { enabled: true } },
      { id: b, patch: { enabled: true } },
    ]);
    const after = await listed(alice);
    expect([after.get(a)?.enabled, after.get(b)?.enabled]).toEqual([true, true]);
    expect(await storedNextCheck(t.db, a)).not.toBeNull();
    expect(await storedNextCheck(t.db, b)).not.toBeNull();
  });
});
