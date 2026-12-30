import type { Insertable } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SubscriptionsTable } from "../db/schema.ts";
import type { DownloadContext } from "../downloads/dispatch.ts";
import { CHANNEL } from "../../test/atom.ts";
import { signedIn } from "../../test/auth.ts";
import { downloadHarness, seededDefault } from "../../test/downloads.ts";
import { insertSubscription } from "../../test/listings.ts";
import { TestDb } from "../../test/testDb.ts";
import { websubReconciler } from "./duty.ts";
import { type FetchHub, HUB } from "./hub.ts";

/**
 * WebSub subscriptions (docs/automation.md#checks): the leader keeps Google's hub
 * subscribed to the channels whose subscriptions check by push, and to no others.
 */

let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let profileId: string;
let n = 0;

const BASE = "https://uro.example.com";
const TOPIC = `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${CHANNEL}`;

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
  profileId = (await seededDefault(t.db)).id;
});
afterAll(async () => {
  await h.close();
  await t.close();
});
beforeEach(async () => {
  await t.db.deleteFrom("websub_topics").execute();
  await t.db.deleteFrom("subscriptions").execute();
  await t.db.deleteFrom("task_events").execute();
});

const withBase = (publicBaseUrl: string | null): DownloadContext => ({ ...h.ctx, publicBaseUrl });

/** A subscription of a fresh user to Blender's channel, checking by push (backup every 6 hours). */
async function subscription(columns: Partial<Insertable<SubscriptionsTable>> = {}) {
  const { userId } = await signedIn(t.db, { username: `hub${String(++n)}` });
  return insertSubscription(t.db, {
    userId,
    profileId,
    sourceId: CHANNEL,
    feeds: [{ name: "Videos", url: "https://www.youtube.com/@BlenderOfficial/videos" }],
    columns: { push: true, ...columns },
  });
}

/** Google's hub, answering `status`, noting each ask's form. */
function hub(status = 202) {
  const asked: URLSearchParams[] = [];
  const fetchImpl: FetchHub = (url, init) => {
    expect(url).toBe(HUB);
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    asked.push(new URLSearchParams(init.body as URLSearchParams));
    return Promise.resolve(new Response(null, { status }));
  };
  return { asked, fetchImpl };
}

const topics = () => t.db.selectFrom("websub_topics").selectAll().execute();
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

describe("the WebSub duty", () => {
  it("subscribes a channel newly checked by push, once, with a random callback and secret", async () => {
    await subscription();
    await subscription();
    const google = hub();
    const pass = websubReconciler(withBase(BASE), google.fetchImpl);
    await pass();
    await pass();
    const [row] = await topics();
    expect(google.asked).toHaveLength(1);
    expect(Object.fromEntries(google.asked[0] ?? [])).toEqual({
      "hub.mode": "subscribe",
      "hub.topic": TOPIC,
      "hub.callback": `${BASE}/api/public/websub/${row?.token ?? ""}`,
      "hub.verify": "async",
      "hub.secret": row?.secret,
      "hub.lease_seconds": "864000",
    });
    expect(row).toMatchObject({ channel_id: CHANNEL, wanted: "subscribe", error: null });
    expect(row?.token).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.secret).not.toBe(row?.token);
    // Logged in Admin › Health's Events: two people's subscriptions want it, so it names neither.
    const logged = await t.db
      .selectFrom("task_events")
      .select(["task", "outcome", "summary", "subject", "user_id"])
      .execute();
    expect(logged).toEqual([
      {
        task: "websub",
        outcome: "did_something",
        summary: "Asked YouTube's hub to push new videos; the hub will confirm",
        subject: "Blender (2 subscriptions)",
        user_id: null,
      },
    ]);
  });

  it("renews a lease ending within a day, and asks again when the hub never confirmed", async () => {
    await subscription();
    const google = hub();
    const pass = websubReconciler(withBase(BASE), google.fetchImpl);
    await pass();
    const lasting = new Date(Date.now() + 5 * 86_400_000);
    await t.db
      .updateTable("websub_topics")
      .set({ requested_at: hoursAgo(2), lease_until: lasting })
      .execute();
    await pass();
    expect(google.asked).toHaveLength(1);
    const ending = new Date(Date.now() + 12 * 3_600_000);
    await t.db.updateTable("websub_topics").set({ lease_until: ending }).execute();
    await pass();
    expect(google.asked).toHaveLength(2);
    await t.db
      .updateTable("websub_topics")
      .set({ requested_at: hoursAgo(2), lease_until: null })
      .execute();
    await pass();
    expect(google.asked).toHaveLength(3);
  });

  it("subscribes again at a new public URL", async () => {
    await subscription();
    const google = hub();
    await websubReconciler(withBase(BASE), google.fetchImpl)();
    await websubReconciler(withBase("https://new.example.com"), google.fetchImpl)();
    const [row] = await topics();
    expect(google.asked.map((f) => f.get("hub.callback"))).toEqual([
      `${BASE}/api/public/websub/${row?.token ?? ""}`,
      `https://new.example.com/api/public/websub/${row?.token ?? ""}`,
    ]);
    expect(row?.callback).toBe(`https://new.example.com/api/public/websub/${row?.token ?? ""}`);
  });

  it("unsubscribes a channel no longer checked by push, forgetting it a day on if the hub never confirms", async () => {
    const id = await subscription();
    const google = hub();
    const pass = websubReconciler(withBase(BASE), google.fetchImpl);
    await pass();
    await t.db.updateTable("subscriptions").set({ push: false }).where("id", "=", id).execute();
    await pass();
    expect(google.asked.map((f) => f.get("hub.mode"))).toEqual(["subscribe", "unsubscribe"]);
    expect(google.asked[1]?.has("hub.secret")).toBe(false);
    // Push is off, but the stop is still logged as that subscription's.
    expect(
      await t.db
        .selectFrom("task_events")
        .select(["summary", "subscription_id"])
        .orderBy("at")
        .execute(),
    ).toEqual([
      {
        summary: "Asked YouTube's hub to push new videos; the hub will confirm",
        subscription_id: id,
      },
      { summary: "Asked YouTube's hub to stop pushing; the hub will confirm", subscription_id: id },
    ]);
    expect(await topics()).toMatchObject([{ wanted: "unsubscribe" }]);
    await pass();
    expect(google.asked).toHaveLength(2);
    await t.db
      .updateTable("websub_topics")
      .set({ requested_at: hoursAgo(25) })
      .execute();
    await pass();
    expect(await topics()).toEqual([]);
  });

  it("subscribes again to a channel checked by push again while unsubscribing", async () => {
    const id = await subscription();
    const google = hub();
    const pass = websubReconciler(withBase(BASE), google.fetchImpl);
    await pass();
    await t.db.updateTable("subscriptions").set({ push: false }).where("id", "=", id).execute();
    await pass();
    await t.db.updateTable("subscriptions").set({ push: true }).where("id", "=", id).execute();
    await pass();
    expect(google.asked.map((f) => f.get("hub.mode"))).toEqual([
      "subscribe",
      "unsubscribe",
      "subscribe",
    ]);
    expect(await topics()).toMatchObject([{ wanted: "subscribe" }]);
  });

  it("wants no channel polled, paused, or a playlist", async () => {
    await subscription({ push: false });
    await subscription({ enabled: false, next_check_at: null });
    await subscription({ kind: "playlist", extractor: "youtubetab" });
    const google = hub();
    await websubReconciler(withBase(BASE), google.fetchImpl)();
    expect(google.asked).toEqual([]);
    expect(await topics()).toEqual([]);
  });

  it("names the subscription that wants a channel's push, not one paused", async () => {
    await subscription({ enabled: false, next_check_at: null });
    const active = await subscription();
    await websubReconciler(withBase(BASE), hub().fetchImpl)();
    expect(
      await t.db.selectFrom("task_events").select(["subject", "subscription_id"]).execute(),
    ).toMatchObject([{ subscription_id: active }]);
  });

  it("notes why the hub refused", async () => {
    const owner = await subscription();
    await websubReconciler(withBase(BASE), hub(500).fetchImpl)();
    expect(await topics()).toMatchObject([{ error: "the hub answered 500" }]);
    const logged = await t.db
      .selectFrom("task_events")
      .select(["outcome", "summary", "detail", "subscription_id"])
      .where("subscription_id", "=", owner)
      .execute();
    expect(logged).toEqual([
      {
        outcome: "failed",
        summary: "Asked YouTube's hub to push new videos: the request failed",
        detail: "the hub answered 500",
        subscription_id: owner,
      },
    ]);
  });

  it("forgets every channel without a public URL, asking the hub nothing", async () => {
    await subscription();
    await websubReconciler(withBase(BASE), hub().fetchImpl)();
    const google = hub();
    await websubReconciler(withBase(null), google.fetchImpl)();
    expect(google.asked).toEqual([]);
    expect(await topics()).toEqual([]);
  });
});
