import type { Insertable } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SubscriptionsTable } from "../../db/schema.ts";
import { atom, atomEntry, CHANNEL } from "../../../test/atom.ts";
import { signedIn } from "../../../test/auth.ts";
import { downloadHarness, seededDefault } from "../../../test/downloads.ts";
import { liveJobs } from "../../../test/jobs.ts";
import { insertSubscription } from "../../../test/listings.ts";
import { TestDb } from "../../../test/testDb.ts";
import type { FetchFeed } from "./feed.ts";
import { feedWatcher } from "./feedDuty.ts";

/**
 * Feed looks (docs/automation.md#watching-for-new-videos): the leader looks at each watched YouTube
 * subscription's feed every 15 minutes, and queues a check when it shows a video not seen yet.
 */

let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let profileId: string;
let n = 0;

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
  await t.db.deleteFrom("subscriptions").execute();
});
afterEach(() => {
  vi.useRealTimers();
});

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const iso = (d: Date) => d.toISOString();
const UULF = `https://www.youtube.com/feeds/videos.xml?playlist_id=UULF${CHANNEL.slice(2)}`;

/** A watched subscription of a fresh user, checked an hour ago, following Videos. */
async function subscription(columns: Partial<Insertable<SubscriptionsTable>> = {}) {
  const { userId } = await signedIn(t.db, { username: `feed${String(++n)}` });
  return insertSubscription(t.db, {
    userId,
    profileId,
    sourceId: CHANNEL,
    feeds: [{ name: "Videos", url: "https://www.youtube.com/@BlenderOfficial/videos" }],
    columns: { last_checked_at: ago(60), ...columns },
  });
}

/** A fetch answering each feed URL from `feeds` (an empty feed otherwise), noting what it asked. */
function youtube(feeds: Record<string, () => Response> = {}) {
  const asked: string[] = [];
  const fetchImpl: FetchFeed = (url) => {
    asked.push(url);
    return Promise.resolve(feeds[url]?.() ?? new Response(atom()));
  };
  return { asked, fetchImpl };
}

async function seen(subscriptionId: string, videoId: string) {
  await t.db
    .insertInto("subscription_items")
    .values({
      subscription_id: subscriptionId,
      extractor: "youtube",
      video_id: videoId,
      title: null,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      outcome: "queued",
      reason: null,
    })
    .execute();
}

const checks = async () =>
  (await liveJobs(t.db, "automation")).map((j) => j.key).filter((k) => k?.startsWith("check|"));

describe("feed looks", () => {
  it("queue a check for a video the feed shows that wasn't seen, out since the last check", async () => {
    const id = await subscription();
    await seen(id, "seenVideo01");
    const yt = youtube({
      [UULF]: () =>
        new Response(
          atom(atomEntry("freshVideo1", iso(ago(10))), atomEntry("seenVideo01", iso(ago(30)))),
        ),
    });
    expect(await feedWatcher(h.ctx, yt.fetchImpl)()).toBe(1);
    expect(yt.asked).toEqual([UULF]);
    expect(await checks()).toEqual([`check|${id}`]);
  });

  it("queue nothing for seen videos, nor for ones out before the last check", async () => {
    const id = await subscription();
    await seen(id, "seenVideo01");
    const yt = youtube({
      [UULF]: () =>
        new Response(
          atom(atomEntry("seenVideo01", iso(ago(10))), atomEntry("olderVideo1", iso(ago(90)))),
        ),
    });
    expect(await feedWatcher(h.ctx, yt.fetchImpl)()).toBe(0);
    expect(yt.asked).toEqual([UULF]);
    expect(await checks()).toEqual([]);
  });

  it("look at each feed once per 15 minutes", async () => {
    const id = await subscription();
    const yt = youtube();
    const pass = feedWatcher(h.ctx, yt.fetchImpl);
    await pass();
    await pass();
    expect(yt.asked).toEqual([UULF]);
    await t.db
      .updateTable("subscriptions")
      .set({ feed_looked_at: ago(16) })
      .where("id", "=", id)
      .execute();
    await pass();
    expect(yt.asked).toEqual([UULF, UULF]);
  });

  it("leave alone Manual, paused, never-checked and other sites' subscriptions, and one being checked", async () => {
    await subscription({ interval_minutes: null });
    await subscription({ enabled: false, next_check_at: null });
    await subscription({ last_checked_at: null });
    await subscription({ extractor: "vimeo", source_id: "12345" });
    await subscription({ lease_until: new Date(Date.now() + 60_000) });
    const yt = youtube();
    await feedWatcher(h.ctx, yt.fetchImpl)();
    expect(yt.asked).toEqual([]);
  });

  it("leave a channel to push once the hub confirmed it, and look at one it hasn't", async () => {
    await subscription({ watch: "push" });
    const values = {
      channel_id: CHANNEL,
      token: "t".repeat(64),
      secret: "s",
      callback: "https://uro.example.com/x",
    };
    await t.db.insertInto("websub_topics").values(values).execute();
    const unconfirmed = youtube();
    await feedWatcher(h.ctx, unconfirmed.fetchImpl)();
    expect(unconfirmed.asked).toEqual([UULF]);
    await t.db
      .updateTable("subscriptions")
      .set({ feed_looked_at: null })
      .where("source_id", "=", CHANNEL)
      .execute();
    await t.db
      .updateTable("websub_topics")
      .set({ lease_until: new Date(Date.now() + 86_400_000) })
      .execute();
    const confirmed = youtube();
    await feedWatcher(h.ctx, confirmed.fetchImpl)();
    expect(confirmed.asked).toEqual([]);
    await t.db.deleteFrom("websub_topics").execute();
  });

  it("go on past a feed that fails, which waits its 15 minutes like the rest", async () => {
    const broken = await subscription({ source_id: "UCaaaaaaaaaaaaaaaaaaaaaa" });
    const working = await subscription();
    const yt = youtube({
      [UULF]: () => new Response(atom(atomEntry("freshVideo1", iso(ago(5))))),
      "https://www.youtube.com/feeds/videos.xml?playlist_id=UULFaaaaaaaaaaaaaaaaaaaaaa": () =>
        new Response("", { status: 503 }),
    });
    expect(await feedWatcher(h.ctx, yt.fetchImpl)()).toBe(1);
    expect(await checks()).toEqual([`check|${working}`]);
    const looked = await t.db
      .selectFrom("subscriptions")
      .select("feed_looked_at")
      .where("id", "=", broken)
      .executeTakeFirstOrThrow();
    expect(looked.feed_looked_at).not.toBeNull();
  });

  it("stop for 30 minutes when YouTube answers 429", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await subscription();
    const limited = youtube({ [UULF]: () => new Response("", { status: 429 }) });
    const pass = feedWatcher(h.ctx, limited.fetchImpl);
    expect(await pass()).toBe(0);
    await subscription({ source_id: "UCbbbbbbbbbbbbbbbbbbbbbb" });
    await pass();
    expect(limited.asked).toEqual([UULF]);
    vi.setSystemTime(Date.now() + 31 * 60_000);
    await pass();
    expect(limited.asked).toHaveLength(2);
  });
});
