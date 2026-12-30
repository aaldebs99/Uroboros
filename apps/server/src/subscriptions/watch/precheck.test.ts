import type { Scenario } from "@uroboros/ytdlp/testing";
import type { Insertable } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SubscriptionsTable } from "../../db/schema.ts";
import { atom, atomEntry, CHANNEL } from "../../../test/atom.ts";
import { signedIn } from "../../../test/auth.ts";
import { seededDefault } from "../../../test/downloads.ts";
import { insertSubscription, listing } from "../../../test/listings.ts";
import { TestDb } from "../../../test/testDb.ts";
import { workerHarness } from "../../../test/workerDeps.ts";
import { checkProcessor } from "../check.ts";
import type { FetchFeed } from "./feed.ts";

/**
 * A check reads YouTube's feed first (docs/automation.md#checks), and lists with yt-dlp only when
 * the feed shows something new, or can't answer for everything a check does.
 */

let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let profileId: string;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db, 1000);
  profileId = (await seededDefault(t.db)).id;
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const base = "https://www.youtube.com/@BlenderOfficial";
const videos = `${base}/videos`;
const shorts = `${base}/shorts`;
const FEED = "https://www.youtube.com/feeds/videos.xml?playlist_id=";
const UULF = `${FEED}UULF${CHANNEL.slice(2)}`;
const UUSH = `${FEED}UUSH${CHANNEL.slice(2)}`;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const primed = ago(600).toISOString();

/** A subscription to Blender's channel, listed and checked an hour ago, that saw `seenVideo01`. */
async function subscription(columns: Partial<Insertable<SubscriptionsTable>> = {}) {
  const { userId } = await signedIn(t.db, { username: `pre${String(++n)}` });
  const id = await insertSubscription(t.db, {
    userId,
    profileId,
    sourceId: CHANNEL,
    feeds: [{ name: "Videos", url: videos, primedAt: primed }],
    columns: { last_checked_at: ago(60), listed_at: ago(60), ...columns },
  });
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
  return id;
}

/** YouTube's feed answering each URL from `feeds` (an empty feed otherwise), noting what it asked. */
function youtube(feeds: Record<string, string> = {}) {
  const asked: string[] = [];
  const fetchFeed: FetchFeed = (url) => {
    asked.push(url);
    return Promise.resolve(new Response(feeds[url] ?? atom()));
  };
  return { asked, fetchFeed };
}

const NOTHING_NEW = atom(
  atomEntry("seenVideo01", ago(30).toISOString()),
  atomEntry("olderVideo1", ago(3 * 1440).toISOString()),
);

/** yt-dlp listing Videos with a new video in it. */
const LISTS: Scenario = {
  steps: [{ stderr: "ERROR: listed something else\n" }],
  exitCode: 1,
  variants: [
    {
      whenArg: videos,
      steps: [{ stdout: listing(videos, [{ id: "freshVideo1" }, { id: "seenVideo01" }]) }],
    },
  ],
};
/** yt-dlp failing, should a check run it. */
const NEVER: Scenario = {
  steps: [{ stderr: "ERROR: listed when it should not have\n" }],
  exitCode: 1,
};

async function check(id: string, scenario: Scenario, fetchFeed: FetchFeed) {
  const deps = await h.deps(scenario);
  await checkProcessor({ ...deps, fetchFeed })({ data: { subscriptionId: id } });
  return t.db
    .selectFrom("subscriptions")
    .select(["last_checked_at", "listed_at", "last_error_message"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
}

const items = (id: string) =>
  t.db
    .selectFrom("subscription_items")
    .select("video_id")
    .where("subscription_id", "=", id)
    .orderBy("video_id")
    .execute();

describe("a check reading YouTube's feed first", () => {
  it("ends there when the feed shows nothing new, with no yt-dlp", async () => {
    const id = await subscription();
    const yt = youtube({ [UULF]: NOTHING_NEW });
    const row = await check(id, NEVER, yt.fetchFeed);
    expect(yt.asked).toEqual([UULF]);
    expect(row.last_error_message).toBeNull();
    expect(row.last_checked_at?.getTime()).toBeGreaterThan(ago(1).getTime());
    expect(row.listed_at?.getTime()).toBeLessThan(ago(59).getTime());
    const logged = await t.db
      .selectFrom("task_events")
      .select(["outcome", "summary"])
      .where("subscription_id", "=", id)
      .execute();
    expect(logged).toEqual([{ outcome: "nothing", summary: "Read YouTube's feed: nothing new" }]);
  });

  it("lists in full when the feed shows a video not seen, out since the last listing", async () => {
    const id = await subscription();
    const yt = youtube({ [UULF]: atom(atomEntry("freshVideo1", ago(5).toISOString())) });
    const row = await check(id, LISTS, yt.fetchFeed);
    expect(row.last_error_message).toBeNull();
    expect(row.listed_at?.getTime()).toBeGreaterThan(ago(1).getTime());
    expect((await items(id)).map((i) => i.video_id)).toEqual(["freshVideo1", "seenVideo01"]);
  });

  it("reads each followed tab's feed", async () => {
    const id = await subscription({
      feeds: JSON.stringify([
        { name: "Videos", url: videos, primedAt: primed },
        { name: "Shorts", url: shorts, primedAt: primed },
      ]),
    });
    const yt = youtube({ [UULF]: NOTHING_NEW });
    await check(id, NEVER, yt.fetchFeed);
    expect(yt.asked.sort()).toEqual([UULF, UUSH].sort());
  });

  it.each<[string, Partial<Insertable<SubscriptionsTable>>]>([
    ["after a push or Check now", { listed_at: null }],
    ["on a feed's first check", { feeds: JSON.stringify([{ name: "Videos", url: videos }]) }],
    [
      "for a playlist, whose feed is in its own order",
      { kind: "playlist", extractor: "youtubetab", source_id: "PLa1F2ddGya_8NhFM-rx_xh5Sl" },
    ],
    ["for another site's", { extractor: "vimeo" }],
  ])("lists in full %s", async (_, columns) => {
    const id = await subscription(columns);
    const yt = youtube({ [UULF]: NOTHING_NEW });
    const row = await check(id, LISTS, yt.fetchFeed);
    expect(row.last_error_message).toBeNull();
    expect(row.listed_at?.getTime()).toBeGreaterThan(ago(1).getTime());
    expect(yt.asked).toEqual([]);
  });

  it("lists in full while a video it holds back is due", async () => {
    const id = await subscription();
    await t.db
      .updateTable("subscription_items")
      .set({ outcome: "waiting", due_at: ago(1) })
      .where("subscription_id", "=", id)
      .execute();
    const row = await check(id, LISTS, youtube({ [UULF]: NOTHING_NEW }).fetchFeed);
    expect(row.listed_at?.getTime()).toBeGreaterThan(ago(1).getTime());
  });

  it("lists in full when the feed fails", async () => {
    const id = await subscription();
    const failing: FetchFeed = () => Promise.resolve(new Response("", { status: 503 }));
    const row = await check(id, LISTS, failing);
    expect(row.last_error_message).toBeNull();
    expect(row.listed_at?.getTime()).toBeGreaterThan(ago(1).getTime());
  });
});
