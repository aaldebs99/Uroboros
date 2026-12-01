import { fixture, type Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { createCheck } from "../streams/checks.ts";
import { streamCheckProcessor } from "./streamCheck.ts";

/** A pasted link's check before it is watched (docs/streams.md#checking-a-link). */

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

const VIDEO = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
const BLENDER = {
  key: "youtube:UCSMOQeBJ2RAnuFungnQOxLg",
  aliases: ["youtube:@blenderofficial"],
  site: "youtube",
  name: "Blender",
  liveUrl: "https://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg/live",
};

/** yt-dlp answering with the probe fixture, `overrides` on top. */
async function answering(overrides: Record<string, unknown>): Promise<Scenario> {
  const raw = JSON.parse(await fixture("probe-video.json")) as Record<string, unknown>;
  return { steps: [{ stdout: JSON.stringify({ ...raw, ...overrides }) }] };
}
const LIVE = { live_status: "is_live", format_id: "134+140" };
const ON_DEMAND = { live_status: "not_live", format_id: "134+140" };

async function checked(scenario: Scenario, url = VIDEO) {
  const me = await signedIn(t.db, { username: `sc${String(++n)}` });
  const id = await createCheck(t.db, me.userId, { url, videoCodecs: [] });
  await streamCheckProcessor(await h.deps(scenario))({ data: { checkId: id } });
  return t.db
    .selectFrom("stream_checks")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
}

describe("a link's check", () => {
  it("finds a live stream, its channel by its lasting id, and keeps the pull and yt-dlp's answer", async () => {
    const raw = JSON.parse(await fixture("probe-video.json")) as {
      formats: { format_id: string }[];
    };
    const merged = raw.formats.filter((f) => f.format_id === "134" || f.format_id === "140");
    const row = await checked(await answering({ ...LIVE, requested_formats: merged }));
    expect(row).toMatchObject({
      outcome: "live",
      title: "Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film",
      channel: BLENDER,
      // At the best available, the height it came to; and what the source offers, kept for the
      // pull a watch links.
      pending: {
        mode: "live",
        quality: "360",
        videoId: "aqz-KE-bpKQ",
        extractor: "youtube",
        offers: { video: [{ height: 360 }, { height: 144 }], audio: true },
      },
      error_kind: null,
    });
    expect(row.checked_at).not.toBeNull();
    const kept = (row.replay as { info: { formats: { format_id: string }[] } }).info.formats;
    expect(kept.slice(0, 2)).toEqual(merged);
  });

  it("finds a video on demand, keeping its channel to save and the pull to stream it", async () => {
    const row = await checked(await answering(ON_DEMAND));
    expect(row).toMatchObject({
      outcome: "on_demand",
      channel: BLENDER,
      pending: { mode: "on_demand", duration: 635 },
    });
  });

  it("asks about a channel's page at its live link", async () => {
    const page = "https://www.youtube.com/@BlenderOfficial";
    const row = await checked(
      {
        steps: [{ stderr: "ERROR: wrong link asked\n" }],
        exitCode: 1,
        variants: [
          {
            whenArg: "https://www.youtube.com/@BlenderOfficial/live",
            ...(await answering(LIVE)),
          },
        ],
      },
      page,
    );
    expect(row).toMatchObject({ outcome: "live", channel: BLENDER });
  });

  it("finds a channel that isn't live right now, named from its link", async () => {
    const row = await checked(
      {
        steps: [{ stderr: "ERROR: [twitch:stream] lofigirl: The channel is not currently live\n" }],
        exitCode: 1,
      },
      "https://www.twitch.tv/LofiGirl",
    );
    expect(row).toMatchObject({
      outcome: "offline",
      channel: {
        key: "twitch:lofigirl",
        name: "LofiGirl",
        liveUrl: "https://www.twitch.tv/lofigirl",
      },
      pending: null,
      error_kind: null,
    });
  });

  it("finds a scheduled stream, to save or to wait for", async () => {
    const row = await checked(
      await answering({
        live_status: "is_upcoming",
        formats: [],
        format_id: null,
        timestamp: null,
        release_timestamp: Math.floor(Date.now() / 1000) + 86_400,
      }),
    );
    expect(row).toMatchObject({ outcome: "upcoming", channel: BLENDER, pending: null });
    expect(row.release_at?.getTime()).toBeGreaterThan(Date.now());
  });

  it("says a playlist isn't a stream, and why yt-dlp couldn't check a link", async () => {
    const playlist = await checked({ steps: [{ stdout: await fixture("probe-playlist.json") }] });
    expect(playlist).toMatchObject({ outcome: "not_a_stream", channel: null });
    const failed = await checked({
      steps: [
        { stderr: "ERROR: [youtube] x: Private video. Sign in if you've been granted access\n" },
      ],
      exitCode: 1,
    });
    expect(failed).toMatchObject({ outcome: "failed", error_kind: "private" });
  });

  it("leaves a check that is already settled", async () => {
    const me = await signedIn(t.db, { username: `sc${String(++n)}` });
    const id = await createCheck(t.db, me.userId, { url: VIDEO, videoCodecs: [] });
    await t.db
      .updateTable("stream_checks")
      .set({ outcome: "failed" })
      .where("id", "=", id)
      .execute();
    await streamCheckProcessor(await h.deps(await answering(LIVE)))({ data: { checkId: id } });
    const row = await t.db
      .selectFrom("stream_checks")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({ outcome: "failed", pending: null });
  });
});
