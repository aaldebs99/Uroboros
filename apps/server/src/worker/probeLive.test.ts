import { fixture, type Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { seededDefault } from "../../test/downloads.ts";
import { listedNotices, turnOff } from "../../test/notices.ts";
import { queuedPushes } from "../../test/rateLimits.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { RequeueError } from "../jobs/errors.ts";
import { LIVE_CHECK_EVERY_MS } from "./liveRequest.ts";
import { probeProcessor } from "./probe.ts";

/**
 * A pasted live link (docs/downloads.md "Live links"): downloaded from its broadcast's start, or,
 * when its site keeps nothing to fetch that from, waited on until the broadcast ends and then
 * downloaded from its VOD.
 */

let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let user: SignedIn;

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db);
});
let n = 0;
beforeEach(async () => {
  user = await signedIn(t.db, { username: `live${String(++n)}` });
});
afterAll(async () => {
  await h.close();
  await t.close();
});

/** When the broadcast began, by its site's clock (seconds). */
const BEGAN = 1_796_763_479;

/** yt-dlp's answer for a video: the clip's, as `fields` say. */
async function video(fields: Record<string, unknown>): Promise<string> {
  return JSON.stringify({
    ...(JSON.parse(await fixture("probe-video.json")) as object),
    ...fields,
  });
}

const NOT_FROM_START =
  "ERROR: [kick:live] 142717934: --live-from-start is passed, but there are no formats that can be downloaded from the start. If you want to download from the current time, use --no-live-from-start\n";
const OFFLINE = "ERROR: [kick:live] somebody: The channel is not currently live\n";

async function request(
  url: string,
  waiting?: { since?: number; createdAt?: Date },
): Promise<string> {
  const p = await seededDefault(t.db);
  const row = await t.db
    .insertInto("download_requests")
    .values({
      user_id: user.userId,
      url,
      profile_id: p.id,
      ...(waiting === undefined
        ? {}
        : {
            state: "waiting" as const,
            kind: "video" as const,
            title: "A broadcast",
            live_since: new Date((waiting.since ?? BEGAN) * 1000),
            ...(waiting.createdAt === undefined ? {} : { created_at: waiting.createdAt }),
          }),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

const load = (id: string) =>
  t.db.selectFrom("download_requests").selectAll().where("id", "=", id).executeTakeFirstOrThrow();

const downloadsOf = (id: string) =>
  t.db
    .selectFrom("downloads")
    .select(["url", "extractor", "video_id", "title", "dispatched_at"])
    .where("request_id", "=", id)
    .execute();

/** Runs the request's probe job; what it threw (a requeue, say), or null. */
async function probeJob(id: string, scenario: Scenario): Promise<unknown> {
  const deps = await h.deps(scenario);
  return probeProcessor(deps)({ data: { requestId: id } }).then(
    () => null,
    (err: unknown) => err,
  );
}

const twitchVod = (live: "is_live" | "was_live") =>
  video({
    id: "v2953199074",
    extractor: "twitch:vod",
    extractor_key: "TwitchVod",
    webpage_url: "https://www.twitch.tv/videos/2953199074",
    live_status: live,
    timestamp: BEGAN,
    title: "Chatting",
  });

describe("a pasted live link", () => {
  it("downloads its broadcast from the start, as yt-dlp answers: Twitch's VOD of it", async () => {
    const id = await request("https://www.twitch.tv/somebody");
    const answer = await twitchVod("is_live");
    expect(await probeJob(id, { steps: [{ stdout: answer }] })).toBeNull();
    expect(await load(id)).toMatchObject({ state: "queued", kind: "video" });
    expect(await downloadsOf(id)).toMatchObject([
      {
        url: "https://www.twitch.tv/videos/2953199074",
        extractor: "twitchvod",
        video_id: "v2953199074",
        title: "Chatting",
      },
    ]);
    expect(await h.lastArgv()).toContain("--live-from-start");
  });

  it("drops the time yt-dlp adds to a live title", async () => {
    const id = await request("https://www.youtube.com/@someone/live");
    const answer = await video({ live_status: "is_live", title: "Lofi radio 2026-12-09 06:21" });
    await probeJob(id, { steps: [{ stdout: answer }] });
    expect(await downloadsOf(id)).toMatchObject([{ title: "Lofi radio" }]);
  });

  it("waits for the end of a broadcast it can't fetch from its start, keeping its link and start", async () => {
    const id = await request("https://kick.com/Somebody");
    const live = await video({
      id: "142717934",
      extractor_key: "Kick",
      webpage_url: "https://kick.com/somebody",
      live_status: "is_live",
      timestamp: BEGAN,
      title: "Just chatting",
    });
    const thrown = await probeJob(id, {
      steps: [{ stdout: live }],
      variants: [
        { whenArg: "--live-from-start", steps: [{ stderr: NOT_FROM_START }], exitCode: 1 },
      ],
    });
    expect(thrown).toBeInstanceOf(RequeueError);
    expect((thrown as RequeueError).delayMs).toBe(LIVE_CHECK_EVERY_MS);
    const req = await load(id);
    expect(req).toMatchObject({
      state: "waiting",
      url: "https://kick.com/somebody",
      title: "Just chatting",
    });
    expect(req.live_since?.getTime()).toBe(BEGAN * 1000);
    expect(await downloadsOf(id)).toEqual([]);
  });

  it("takes a finished video yt-dlp picked for a live channel's broadcast as no VOD of it", async () => {
    const id = await request("https://www.twitch.tv/somebody");
    const live = await video({
      extractor: "twitch:stream",
      extractor_key: "TwitchStream",
      webpage_url: "https://www.twitch.tv/somebody",
      live_status: "is_live",
      timestamp: BEGAN,
    });
    const thrown = await probeJob(id, {
      steps: [{ stdout: live }],
      variants: [
        { whenArg: "--live-from-start", steps: [{ stdout: await twitchVod("was_live") }] },
      ],
    });
    expect(thrown).toBeInstanceOf(RequeueError);
    expect(await load(id)).toMatchObject({ state: "waiting" });
  });
});

describe("a live link waiting for its broadcast to end", () => {
  it("looks again later while the broadcast is on", async () => {
    const id = await request("https://kick.com/somebody", {});
    const thrown = await probeJob(id, { steps: [{ stderr: NOT_FROM_START }], exitCode: 1 });
    expect(thrown).toBeInstanceOf(RequeueError);
    expect(await load(id)).toMatchObject({ state: "waiting" });
  });

  it("downloads from the start after all once a VOD of it appears", async () => {
    const id = await request("https://www.twitch.tv/somebody", {});
    expect(await probeJob(id, { steps: [{ stdout: await twitchVod("is_live") }] })).toBeNull();
    expect(await load(id)).toMatchObject({ state: "queued" });
    expect(await downloadsOf(id)).toMatchObject([{ video_id: "v2953199074" }]);
  });

  it("downloads a video's own link as it is once its broadcast is over", async () => {
    const id = await request("https://www.youtube.com/watch?v=aqz-KE-bpKQ", {});
    const over = await video({ live_status: "was_live" });
    expect(await probeJob(id, { steps: [{ stdout: over }] })).toBeNull();
    expect(await downloadsOf(id)).toMatchObject([{ video_id: "aqz-KE-bpKQ" }]);
  });

  it("finds a channel's broadcast, once over, as the newest of its VODs begun with it", async () => {
    const id = await request("https://kick.com/somebody", {});
    const vodUrl = "https://kick.com/somebody/videos/01a25772-e408-7433-a9a7-4fc7a1417baa";
    const listing = JSON.stringify({
      _type: "playlist",
      id: "somebody",
      title: "somebody - Videos sorted by Date",
      extractor_key: "KickVideos",
      entries: [{ _type: "url", ie_key: "KickVOD", id: "01a25772", url: `${vodUrl}#__x=1` }],
    });
    const vod = await video({
      id: "01a25772",
      extractor_key: "KickVOD",
      webpage_url: vodUrl,
      live_status: "was_live",
      timestamp: BEGAN - 2,
    });
    expect(
      await probeJob(id, {
        steps: [{ stderr: OFFLINE }],
        exitCode: 1,
        variants: [
          { whenArg: "https://kick.com/somebody/videos", steps: [{ stdout: listing }] },
          { whenArg: vodUrl, steps: [{ stdout: vod }] },
        ],
      }),
    ).toBeNull();
    expect(await load(id)).toMatchObject({ state: "queued" });
    expect(await downloadsOf(id)).toMatchObject([{ url: vodUrl, video_id: "01a25772" }]);
  });

  it("fails a broadcast that left no VOD, telling its person", async () => {
    const id = await request("https://www.twitch.tv/somebody", {});
    const listing = JSON.stringify({
      _type: "playlist",
      id: "somebody",
      extractor_key: "TwitchVideos",
      entries: [
        { _type: "url", ie_key: "TwitchVod", id: "v1", url: "https://www.twitch.tv/videos/1" },
      ],
    });
    // The channel's newest VOD is of a broadcast a day before.
    const older = await video({ id: "v1", live_status: "was_live", timestamp: BEGAN - 86_400 });
    expect(
      await probeJob(id, {
        steps: [{ stderr: OFFLINE }],
        exitCode: 1,
        variants: [
          {
            whenArg: "https://www.twitch.tv/somebody/videos?filter=archives&sort=time",
            steps: [{ stdout: listing }],
          },
          { whenArg: "https://www.twitch.tv/videos/1", steps: [{ stdout: older }] },
        ],
      }),
    ).toBeNull();
    expect(await load(id)).toMatchObject({
      state: "failed",
      error_kind: "unavailable",
      error_message: "the broadcast left no VOD",
    });
    expect(await downloadsOf(id)).toEqual([]);
    expect((await listedNotices(t.db, user.userId)).map((x) => x.title)).toContain(
      "Broadcast not downloaded",
    );
  });

  it("gives up on a broadcast still on two days later", async () => {
    const id = await request("https://kick.com/somebody", {
      createdAt: new Date(Date.now() - 49 * 60 * 60 * 1000),
    });
    expect(await probeJob(id, { steps: [{ stderr: NOT_FROM_START }], exitCode: 1 })).toBeNull();
    expect(await load(id)).toMatchObject({ state: "failed", error_kind: "timed_out" });
    expect((await listedNotices(t.db, user.userId)).map((x) => x.tag)).toContain(`live:${id}`);
  });

  it("tells nothing of it to a person who turned recordings off", async () => {
    await turnOff(t.db, user.userId, { bell: ["recordings"], push: ["recordings"] });
    const id = await request("https://kick.com/somebody", {
      createdAt: new Date(Date.now() - 49 * 60 * 60 * 1000),
    });
    expect(await probeJob(id, { steps: [{ stderr: NOT_FROM_START }], exitCode: 1 })).toBeNull();
    expect(await load(id)).toMatchObject({ state: "failed" });
    expect(await listedNotices(t.db, user.userId)).toEqual([]);
    expect(await queuedPushes(t.db, user.userId)).toEqual([]);
  });
});
