import { fixture, type Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { listedNotices } from "../../test/notices.ts";
import { holdSite, loggedLimits, queuedPushes } from "../../test/rateLimits.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { RequeueError } from "../jobs/errors.ts";
import { saveLogin } from "../siteLogins/store.ts";
import { liveCheckProcessor } from "./check.ts";

/** A saved stream channel's live check (docs/streams.md#channels). */

let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

/** yt-dlp answering that broadcast `id` is live (or `status`), from the probe fixture. */
async function answering(id: string, status = "is_live", more: object = {}): Promise<Scenario> {
  const raw = JSON.parse(await fixture("probe-video.json")) as Record<string, unknown>;
  const answer = { ...raw, id, live_status: status, format_id: "134+140", ...more };
  return { steps: [{ stdout: JSON.stringify(answer) }] };
}
const failing = (stderr: string): Scenario => ({ steps: [{ stderr }], exitCode: 1 });
const OFFLINE = failing("ERROR: [youtube:tab] somebody: The channel is not currently live\n");
const PRIVATE = failing(
  "ERROR: [youtube] x: Private video. Sign in if you've been granted access\n",
);

interface Seed {
  site?: string;
  liveUrl?: string;
  notify?: boolean;
  live?: { state: "live"; videoId: string };
}

/** A channel of a new person's: a YouTube handle unless said. */
async function channel(o: Seed = {}) {
  const me = await signedIn(t.db, { username: `lc${String(++n)}` });
  const handle = `@chan${String(n)}`;
  const { id } = await t.db
    .insertInto("stream_channels")
    .values({
      user_id: me.userId,
      channel_key: `youtube:${handle}`,
      site: o.site ?? "youtube",
      name: `Channel ${String(n)}`,
      live_url: o.liveUrl ?? `https://www.youtube.com/${handle}/live`,
      notify: o.notify ?? true,
      check_minutes: 5,
      ...(o.live === undefined
        ? {}
        : {
            live_state: o.live.state,
            live_video_id: o.live.videoId,
            notified_video_id: o.live.videoId,
          }),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return { userId: me.userId, id };
}

const run = async (channelId: string, scenario: Scenario) =>
  liveCheckProcessor(await h.deps(scenario))({ data: { channelId } });
const row = (id: string) =>
  t.db.selectFrom("stream_channels").selectAll().where("id", "=", id).executeTakeFirstOrThrow();

describe("a channel's live check", () => {
  it("tells its person once when it goes live, and again only for a new broadcast", async () => {
    const ch = await channel();
    await run(ch.id, await answering("b1"));
    expect(await row(ch.id)).toMatchObject({
      live_state: "live",
      live_video_id: "b1",
      live_title: "Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film",
      failures: 0,
    });
    const since = (await row(ch.id)).live_since;
    expect(since).not.toBeNull();
    expect(await listedNotices(t.db, ch.userId)).toEqual([
      expect.objectContaining({
        kind: "streams",
        title: `Channel ${String(n)} is live`,
        path: `/streams/${ch.id}/watch`,
      }),
    ]);
    expect(await queuedPushes(t.db, ch.userId)).toHaveLength(1);
    // Still live: the same broadcast, since when it was first seen.
    await run(ch.id, await answering("b1"));
    expect((await row(ch.id)).live_since).toEqual(since);
    // Gone, then back on the same broadcast (a reconnect): nothing to say.
    await run(ch.id, OFFLINE);
    expect(await row(ch.id)).toMatchObject({ live_state: "offline", live_video_id: null });
    await run(ch.id, await answering("b1"));
    expect(await queuedPushes(t.db, ch.userId)).toHaveLength(1);
    // A new broadcast after it went off.
    await run(ch.id, OFFLINE);
    await run(ch.id, await answering("b2"));
    expect(await queuedPushes(t.db, ch.userId)).toHaveLength(2);
  });

  it("says nothing of the broadcast its person was watching as they saved it", async () => {
    const ch = await channel({ live: { state: "live", videoId: "b1" } });
    await run(ch.id, await answering("b1"));
    expect(await listedNotices(t.db, ch.userId)).toEqual([]);
  });

  it("lists it in the bell without a push when its notify switch is off", async () => {
    const ch = await channel({ notify: false });
    await run(ch.id, await answering("b1"));
    expect(await listedNotices(t.db, ch.userId)).toHaveLength(1);
    expect(await queuedPushes(t.db, ch.userId)).toEqual([]);
  });

  it("knows a scheduled broadcast and when it starts", async () => {
    const ch = await channel();
    const at = Math.floor(Date.now() / 1000) + 3600;
    await run(
      ch.id,
      await answering("soon", "is_upcoming", {
        formats: [],
        timestamp: null,
        release_timestamp: at,
      }),
    );
    const r = await row(ch.id);
    expect(r.live_state).toBe("upcoming");
    expect(r.release_at?.getTime()).toBe(at * 1000);
    expect(await listedNotices(t.db, ch.userId)).toEqual([]);
  });

  it("learns a YouTube channel's lasting id, keeping its handle as another key", async () => {
    const ch = await channel();
    await run(ch.id, await answering("b1"));
    const r = await row(ch.id);
    expect(r.channel_key).toBe("youtube:UCSMOQeBJ2RAnuFungnQOxLg");
    expect(r.aliases).toEqual(
      expect.arrayContaining([`youtube:@chan${String(n)}`, "youtube:@blenderofficial"]),
    );
    expect(r.live_url).toBe("https://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg/live");
  });

  it("asks with its person's saved logins", async () => {
    const key = Buffer.alloc(32, 7);
    const ch = await channel({ site: "twitch", liveUrl: "https://www.twitch.tv/signedin" });
    await saveLogin(t.db, key, ch.userId, "twitch", { username: "me", password: "pw" });
    const live = await answering("b1");
    const deps = await h.deps({
      steps: [{ copyArgFile: "--netrc-location", name: ".netrc", as: "seen" }, ...live.steps],
    });
    await liveCheckProcessor({ ...deps, ytdlp: { ...deps.ytdlp, secretsKey: key } })({
      data: { channelId: ch.id },
    });
    expect(await h.lastCopied("seen")).toContain('login "me" password "pw"');
  });

  it("waits out a site's rate limit, logging it as a live check's and counting no failure", async () => {
    const ch = await channel({ site: "twitch", liveUrl: "https://www.twitch.tv/limited" });
    const limited = failing("ERROR: [twitch:stream] limited: HTTP Error 429: Too Many Requests\n");
    await expect(run(ch.id, limited)).rejects.toBeInstanceOf(RequeueError);
    expect(await loggedLimits(t.db, "twitch.tv")).toEqual([
      expect.objectContaining({ source: "live_check", url: "https://www.twitch.tv/limited" }),
    ]);
    expect((await row(ch.id)).failures).toBe(0);
  });

  it("asks nothing of a site cooling down", async () => {
    await holdSite(t.db, "kick.com");
    const ch = await channel({ site: "kick", liveUrl: "https://kick.com/somebody" });
    await expect(run(ch.id, PRIVATE)).rejects.toBeInstanceOf(RequeueError);
    expect(await row(ch.id)).toMatchObject({ failures: 0, last_checked_at: null });
  });

  it("counts failed checks, and tells its person once a streak reaches three", async () => {
    const ch = await channel();
    for (let i = 0; i < 4; i++) await run(ch.id, PRIVATE);
    expect(await row(ch.id)).toMatchObject({ failures: 4, live_state: "unknown" });
    expect((await row(ch.id)).last_error_message).not.toBeNull();
    expect(await listedNotices(t.db, ch.userId)).toEqual([
      expect.objectContaining({ title: `Channel ${String(n)}: live checks are failing` }),
    ]);
    expect(await queuedPushes(t.db, ch.userId)).toHaveLength(1);
    await run(ch.id, await answering("b1"));
    expect(await row(ch.id)).toMatchObject({ failures: 0, last_error_message: null });
  });
});
