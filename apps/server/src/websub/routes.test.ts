import { createHmac } from "node:crypto";
import type { Insertable } from "kysely";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../api/app.ts";
import { loggedPath } from "../api/logPath.ts";
import { newSecret } from "../auth/secrets.ts";
import type { SubscriptionsTable } from "../db/schema.ts";
import { atom, atomEntry, CHANNEL } from "../../test/atom.ts";
import { signedIn } from "../../test/auth.ts";
import { downloadHarness, seededDefault } from "../../test/downloads.ts";
import { liveJobs } from "../../test/jobs.ts";
import { insertSubscription } from "../../test/listings.ts";
import { TestDb } from "../../test/testDb.ts";

/**
 * The callback Google's WebSub hub calls (docs/automation.md#checks): verifying a
 * subscription Uroboros asked for, then pushing each new video, signed with the channel's secret.
 */

let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let profileId: string;
let n = 0;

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
  await t.db.deleteFrom("jobs").execute();
  await t.db.deleteFrom("websub_topics").execute();
  await t.db.deleteFrom("subscriptions").execute();
});

/** The app, as the hub reaches it: with no session. */
const app = () =>
  createApp(
    { db: t.db, version: "t", logger: pino({ level: "silent" }), downloads: h.ctx },
    { webDist: null },
  );

/** Blender's channel's row, as the duty leaves it after asking the hub. */
async function topic(wanted: "subscribe" | "unsubscribe" = "subscribe") {
  const token = newSecret();
  const secret = newSecret();
  await t.db
    .insertInto("websub_topics")
    .values({ channel_id: CHANNEL, token, secret, callback: `https://uro.example.com/x`, wanted })
    .execute();
  return { token, secret, path: `/api/public/websub/${token}` };
}

const verify = (path: string, query: Record<string, string>) =>
  app().request(`${path}?${new URLSearchParams(query).toString()}`);

const stored = () => t.db.selectFrom("websub_topics").selectAll().executeTakeFirst();

/** A subscription of a fresh user to Blender's channel, checked and listed an hour ago, by push. */
async function subscription(columns: Partial<Insertable<SubscriptionsTable>> = {}) {
  const { userId } = await signedIn(t.db, { username: `push${String(++n)}` });
  return insertSubscription(t.db, {
    userId,
    profileId,
    sourceId: CHANNEL,
    feeds: [{ name: "Videos", url: "https://www.youtube.com/@BlenderOfficial/videos" }],
    columns: {
      push: true,
      last_checked_at: new Date(Date.now() - 3_600_000),
      listed_at: new Date(Date.now() - 3_600_000),
      ...columns,
    },
  });
}

/** The hub's notification of `xml`, signed with `secret`. */
function push(path: string, xml: string, secret: string, signature?: string) {
  const sig = signature ?? `sha1=${createHmac("sha1", secret).update(xml).digest("hex")}`;
  return app().request(path, {
    method: "POST",
    headers: { "content-type": "application/atom+xml", "x-hub-signature": sig },
    body: xml,
  });
}

const now = () => new Date().toISOString();
const checks = async () =>
  (await liveJobs(t.db, "automation")).map((j) => j.key).filter((k) => k?.startsWith("check|"));

describe("the hub's verification", () => {
  it("echoes the challenge for the topic and mode asked, and keeps the lease it gives", async () => {
    const { path } = await topic();
    const res = await verify(path, {
      "hub.mode": "subscribe",
      "hub.topic": TOPIC,
      "hub.challenge": "c-12345",
      "hub.lease_seconds": "432000",
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("c-12345");
    const lease = (await stored())?.lease_until?.getTime() ?? 0;
    expect(Math.abs(lease - (Date.now() + 432_000_000))).toBeLessThan(10_000);
    const logged = await t.db
      .selectFrom("task_events")
      .select(["task", "outcome", "summary"])
      .orderBy("at", "desc")
      .executeTakeFirst();
    expect(logged).toMatchObject({ task: "websub", outcome: "did_something" });
    expect(logged?.summary).toMatch(
      /^YouTube's hub confirmed push until \d{4}-\d\d-\d\d \d\d:\d\d UTC$/,
    );
  });

  it("is refused for another topic, a mode not asked, or a token that isn't one", async () => {
    const { path } = await topic();
    const ask = { "hub.mode": "subscribe", "hub.topic": TOPIC, "hub.challenge": "c" };
    expect((await verify(path, { ...ask, "hub.topic": `${TOPIC}x` })).status).toBe(404);
    expect((await verify(path, { ...ask, "hub.mode": "unsubscribe" })).status).toBe(404);
    expect((await verify(`/api/public/websub/${newSecret()}`, ask)).status).toBe(404);
    expect((await verify("/api/public/websub/x", ask)).status).toBe(404);
    expect((await stored())?.lease_until).toBeNull();
  });

  it("forgets a channel once the hub confirms its unsubscribe, and notes a denial", async () => {
    const { path } = await topic("unsubscribe");
    const ask = { "hub.mode": "unsubscribe", "hub.topic": TOPIC, "hub.challenge": "bye" };
    expect(await (await verify(path, ask)).text()).toBe("bye");
    expect(await stored()).toBeUndefined();
    const denied = await topic();
    await verify(denied.path, { "hub.mode": "denied", "hub.topic": TOPIC, "hub.reason": "no" });
    expect(await stored()).toMatchObject({ error: "the hub denied it: no" });
    const logged = await t.db
      .selectFrom("task_events")
      .select(["outcome", "summary", "detail"])
      .orderBy("at", "desc")
      .limit(2)
      .execute();
    expect(logged).toEqual([
      { outcome: "failed", summary: "YouTube's hub denied push", detail: "no" },
      { outcome: "did_something", summary: "YouTube's hub confirmed push stopped", detail: null },
    ]);
  });
});

describe("a pushed video", () => {
  it("queues a full check of each subscription checking its channel by push it is new to", async () => {
    const { path, secret } = await topic();
    const pushed = await subscription();
    const polled = await subscription({ push: false });
    const res = await push(path, atom(atomEntry("freshVideo1", now())), secret);
    expect(res.status).toBe(204);
    expect(await checks()).toEqual([`check|${pushed}`]);
    expect((await stored())?.notified_at).not.toBeNull();
    // YouTube's feed may not show the video yet: the check lists in full.
    const listed = await t.db
      .selectFrom("subscriptions")
      .select(["id", "listed_at"])
      .where("id", "in", [pushed, polled])
      .execute();
    expect(listed.find((r) => r.id === pushed)?.listed_at).toBeNull();
    expect(listed.find((r) => r.id === polled)?.listed_at).not.toBeNull();
  });

  it("queues nothing for a video the subscription has seen (an edit of its title), or a deletion", async () => {
    const { path, secret } = await topic();
    const id = await subscription();
    await t.db
      .insertInto("subscription_items")
      .values({
        subscription_id: id,
        extractor: "youtube",
        video_id: "seenVideo01",
        title: null,
        url: "https://www.youtube.com/watch?v=seenVideo01",
        outcome: "queued",
        reason: null,
      })
      .execute();
    await push(path, atom(atomEntry("seenVideo01", now())), secret);
    const deleted = `<feed><at:deleted-entry ref="yt:video:freshVideo1" when="${now()}"/></feed>`;
    await push(path, deleted, secret);
    expect(await checks()).toEqual([]);
  });

  it("is ignored, though answered, unsigned or signed with another secret", async () => {
    const { path, secret } = await topic();
    await subscription();
    const xml = atom(atomEntry("freshVideo1", now()));
    expect((await push(path, xml, newSecret())).status).toBe(204);
    expect((await push(path, xml, secret, "")).status).toBe(204);
    expect((await push(path, xml, secret, "md5=abc")).status).toBe(204);
    expect(await checks()).toEqual([]);
    expect((await stored())?.notified_at).toBeNull();
  });

  it("is ignored for a channel being unsubscribed", async () => {
    const { path, secret } = await topic("unsubscribe");
    await subscription();
    expect((await push(path, atom(atomEntry("freshVideo1", now())), secret)).status).toBe(204);
    expect(await checks()).toEqual([]);
  });
});

it("keeps a callback's token out of the logs", () => {
  const token = newSecret();
  expect(loggedPath(`/api/public/websub/${token}`)).toBe("/api/public/websub/…");
});
