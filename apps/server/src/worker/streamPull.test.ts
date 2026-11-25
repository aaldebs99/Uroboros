import { randomUUID } from "node:crypto";
import { fixture, FakeRun, type Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { eventually } from "../../test/eventually.ts";
import { fmp4Stream } from "../../test/fmp4.ts";
import { linkView, seedStream } from "../../test/streams.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import type { StreamMode } from "../db/streamsSchema.ts";
import type { MediaStore } from "../storage/index.ts";
import { RequeueError } from "../jobs/errors.ts";
import { segmentKey } from "../streams/keys.ts";
import { playlistParts } from "../streams/parts.ts";
import { createView } from "../streams/views.ts";
import type { WorkerDeps } from "./deps.ts";
import { streamPullProcessor, type StreamTimings } from "./streamPull.ts";

/** A stream's pull (docs/streams.md): yt-dlp piped into ffmpeg, cut into parts while watched. */

let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let store: MediaStore;
let n = 0;
const fakes: FakeRun[] = [];

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db);
  store = (await h.deps({ steps: [] })).store;
});
afterAll(async () => {
  await Promise.all(fakes.map((f) => f.close()));
  await h.close();
  await t.close();
});

const FAST: StreamTimings = {
  checkMs: 50,
  watchdogMs: 400,
  restartDelaysMs: [50, 50, 50],
  evictGraceMs: 60_000,
  target: 6,
};

/** fMP4 with a keyframe every 2 s from 0 up to `last`, as the fake ffmpeg's stdout. */
const fragments = (last: number) =>
  ({
    stdoutBase64: fmp4Stream(Array.from({ length: last / 2 + 1 }, (_, i) => i * 2)).toString(
      "base64",
    ),
  }) as const;

/** yt-dlp's probe JSON for the fixture video, live or not. */
async function probeJson(liveStatus: string): Promise<string> {
  const raw = JSON.parse(await fixture("probe-video.json")) as Record<string, unknown>;
  return JSON.stringify({ ...raw, live_status: liveStatus, format_id: "134+140" });
}

/** Deps whose yt-dlp replays `ytdlp` and whose ffmpeg (the pull's) replays `ffmpeg`. */
async function deps(ytdlp: Scenario, ffmpeg: Scenario): Promise<WorkerDeps> {
  return (await depsWith(ytdlp, ffmpeg)).d;
}
async function depsWith(ytdlp: Scenario, ffmpeg: Scenario) {
  const fake = await FakeRun.create(ffmpeg);
  fakes.push(fake);
  return { d: { ...(await h.deps(ytdlp)), ffmpeg: fake.options }, ffmpeg: fake };
}

/** A watched stream in `mode`, queued with nothing pulled yet; its view's id too. */
async function watched(mode: StreamMode) {
  const me = await signedIn(t.db, { username: `pl${String(++n)}` });
  const viewId = await createView(t.db, me.userId, "https://video.example/x", "720");
  const streamId = await seedStream(t.db, store, { mode, state: "queued" });
  await linkView(t.db, viewId, streamId);
  return { streamId, viewId };
}

/** A watched stream seeded with `o`; its view's id too. */
async function watchedWith(o: Parameters<typeof seedStream>[2]) {
  const me = await signedIn(t.db, { username: `pl${String(++n)}` });
  const viewId = await createView(t.db, me.userId, "https://video.example/x", "720");
  const streamId = await seedStream(t.db, store, o);
  await linkView(t.db, viewId, streamId);
  return { streamId, viewId };
}
const twoParts = [
  { n: 0, period: 0, startS: 0, durationS: 6 },
  { n: 1, period: 0, startS: 6, durationS: 6 },
];
const OFFLINE: Scenario = {
  steps: [],
  variants: [
    {
      whenArg: "--dump-single-json",
      steps: [{ stderr: "ERROR: [twitch:stream] somebody: The channel is not currently live\n" }],
      exitCode: 1,
    },
  ],
};

const job = (streamId: string, from?: number) => ({
  data: from === undefined ? { streamId } : { streamId, from },
  signal: new AbortController().signal,
});

const stream = (id: string) =>
  t.db.selectFrom("streams").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
const periods = (id: string) =>
  t.db
    .selectFrom("stream_periods")
    .selectAll()
    .where("stream_id", "=", id)
    .orderBy("period")
    .execute();
const parts = (id: string) =>
  t.db.selectFrom("stream_segments").selectAll().where("stream_id", "=", id).orderBy("n").execute();
const unwatch = (viewId: string) =>
  t.db
    .updateTable("stream_view_live")
    .set({ alive_until: new Date(0) })
    .where("view_id", "=", viewId)
    .execute();

describe("a stream's pull", () => {
  it("pulls a video on demand to its end, storing its parts in order, and ends", async () => {
    const { streamId } = await watched("on_demand");
    const d = await deps({ steps: [] }, { steps: [fragments(20)] });
    await streamPullProcessor(d, FAST).process(job(streamId));
    expect((await parts(streamId)).map((p) => [p.n, p.start_s, p.duration_s])).toEqual([
      [0, 0, 6],
      [1, 6, 6],
      [2, 12, 6],
      [3, 18, 3],
    ]);
    expect(await periods(streamId)).toMatchObject([
      { period: 0, kind: "start", start_s: 0, first_n: 0, init_period: 0 },
    ]);
    expect(await store.stat(segmentKey(streamId, 3))).not.toBeNull();
    expect(await stream(streamId)).toMatchObject({ state: "ended", target_seconds: 6 });
    // The master playlist names what the parts carry, as ffprobe reads the first one.
    expect((await stream(streamId)).plan).toMatchObject({
      codecs: ["avc1.f4000d", "mp4a.40.2"],
      width: 320,
      height: 240,
    });
    expect(await h.lastArgv()).toContain("ffmpeg_o:-copyts -muxdelay 0 -muxpreload 0");
  });

  it("names AAC whose profile ffprobe can't tell as AAC-LC, which browsers take", async () => {
    const { streamId } = await watched("live");
    const probe = JSON.parse(await fixture("ffprobe-clip.json")) as {
      streams: { codec_type: string; mime_codec_string?: string; profile?: string }[];
    };
    for (const s of probe.streams) {
      if (s.codec_type === "audio")
        Object.assign(s, { mime_codec_string: "mp4a.40.0", profile: "unknown" });
    }
    const ffprobe = await FakeRun.create({ steps: [{ stdout: JSON.stringify(probe) }] });
    fakes.push(ffprobe);
    const ytdlp: Scenario = {
      steps: [],
      variants: [
        { whenArg: "--dump-single-json", steps: [{ stdout: await probeJson("was_live") }] },
      ],
    };
    const d = { ...(await deps(ytdlp, { steps: [fragments(8)] })), ffprobe: ffprobe.options };
    await streamPullProcessor(d, FAST).process(job(streamId));
    expect((await stream(streamId)).plan).toMatchObject({ codecs: ["avc1.f4000d", "mp4a.40.2"] });
  });

  it("ends a live stream once yt-dlp says it is over", async () => {
    const { streamId } = await watched("live");
    const ytdlp: Scenario = {
      steps: [],
      variants: [
        { whenArg: "--dump-single-json", steps: [{ stdout: await probeJson("was_live") }] },
      ],
    };
    await streamPullProcessor(await deps(ytdlp, { steps: [fragments(12)] }), FAST).process(
      job(streamId),
    );
    expect(await stream(streamId)).toMatchObject({ state: "ended" });
    expect(await h.lastArgv()).not.toContain("ffmpeg_o:-copyts -muxdelay 0 -muxpreload 0");
  });

  it("takes a jump in a live source's timestamps out of its timeline", async () => {
    const { streamId } = await watched("live");
    const ytdlp: Scenario = {
      steps: [],
      variants: [
        { whenArg: "--dump-single-json", steps: [{ stdout: await probeJson("was_live") }] },
      ],
    };
    const jumping = {
      stdoutBase64: fmp4Stream([0, 2, 4, 7972, 7974, 7976, 7978]).toString("base64"),
    };
    await streamPullProcessor(await deps(ytdlp, { steps: [jumping] }), FAST).process(job(streamId));
    expect((await parts(streamId)).map((p) => [p.start_s, p.duration_s])).toEqual([
      [0, 6],
      [6, 6],
      [12, 1],
    ]);
  });

  it("starts a live pull again on its own timeline while yt-dlp says it is still live", async () => {
    const { streamId, viewId } = await watched("live");
    const ytdlp: Scenario = {
      steps: [],
      variants: [
        { whenArg: "--dump-single-json", steps: [{ stdout: await probeJson("is_live") }] },
      ],
    };
    const { d, ffmpeg } = await depsWith(ytdlp, { steps: [fragments(12)] });
    const run = streamPullProcessor(d, FAST).process(job(streamId));
    await eventually(async () => {
      expect((await periods(streamId)).length).toBeGreaterThanOrEqual(2);
    });
    await unwatch(viewId);
    await run;
    const [first, second] = await periods(streamId);
    // The same bytes make the same init: the restart's parts use the first period's.
    expect(second).toMatchObject({ kind: "restart", init_period: first?.init_period });
    const argv = await ffmpeg.argv();
    expect(argv[argv.indexOf("-output_ts_offset") + 1]).toMatch(/^\d+(\.\d+)?$/);
    expect(await stream(streamId)).toMatchObject({ state: "stopped" });
    expect(await parts(streamId)).toEqual([]);
  });

  it("jumps a video on demand where wanted, dropping the period it left", async () => {
    const { streamId, viewId } = await watched("on_demand");
    const d = await deps({ steps: [] }, { steps: [fragments(12), { sleepMs: 10_000 }] });
    const run = streamPullProcessor(d, FAST).process(job(streamId));
    await eventually(async () => {
      expect((await parts(streamId)).length).toBeGreaterThan(0);
    });
    await t.db
      .updateTable("streams")
      .set({ wanted_from: 100 })
      .where("id", "=", streamId)
      .execute();
    await eventually(async () => {
      expect((await periods(streamId)).map((p) => p.kind)).toEqual(["start", "jump"]);
    });
    expect(await h.lastArgv()).toEqual(expect.arrayContaining(["--download-sections", "*100-inf"]));
    const left = (await parts(streamId)).filter((p) => p.period === 0);
    expect(left.every((p) => p.evicted_at !== null)).toBe(true);
    await unwatch(viewId);
    await run;
  });

  it("starts a jump it was queued for, on a stream whose pull had ended", async () => {
    const { streamId } = await watched("on_demand");
    await streamPullProcessor(await deps({ steps: [] }, { steps: [fragments(6)] }), FAST).process(
      job(streamId, 250),
    );
    expect(await h.lastArgv()).toEqual(expect.arrayContaining(["--download-sections", "*250-inf"]));
    expect((await periods(streamId)).map((p) => p.kind)).toEqual(["jump"]);
  });

  it("makes a jump asked for while no pull ran, on a stream whose pull had ended", async () => {
    const { streamId } = await watchedWith({
      mode: "on_demand",
      state: "queued",
      periods: [{ period: 0, startS: 0, firstN: 0, wantedS: 0 }],
      parts: twoParts,
    });
    await t.db
      .updateTable("streams")
      .set({ wanted_from: 250 })
      .where("id", "=", streamId)
      .execute();
    await streamPullProcessor(await deps({ steps: [] }, { steps: [fragments(6)] }), FAST).process(
      job(streamId),
    );
    expect(await h.lastArgv()).toEqual(expect.arrayContaining(["--download-sections", "*250-inf"]));
    expect((await periods(streamId)).map((p) => [p.kind, p.wanted_s])).toEqual([
      ["start", 0],
      ["jump", 250],
    ]);
  });

  it("keeps the period a jump left listed until the jump's first part is", async () => {
    const { streamId } = await watchedWith({
      mode: "on_demand",
      state: "queued",
      periods: [{ period: 0, startS: 0, firstN: 0, wantedS: 0 }],
      parts: twoParts,
    });
    const d = await deps({ steps: [] }, { steps: [fragments(6)] });
    // What a player asking for the playlist gets while the jump's first part is being stored.
    const listed: (number[] | null)[] = [];
    const watching: MediaStore = {
      ...d.store,
      async putBytes(key, bytes, type) {
        if (key === segmentKey(streamId, 2)) {
          const now = await playlistParts(t.db, streamId, "on_demand");
          listed.push(now === null ? null : now.segments.map((s) => s.n));
        }
        await d.store.putBytes(key, bytes, type);
      },
    };
    await streamPullProcessor({ ...d, store: watching }, FAST).process(job(streamId, 250));
    expect(listed).toEqual([[0, 1]]);
    expect((await parts(streamId)).filter((p) => p.period === 0 && p.evicted_at === null)).toEqual(
      [],
    );
  });

  it("comes back to a jump whose first run broke, not to the period it left", async () => {
    const { streamId } = await watchedWith({
      mode: "on_demand",
      periods: [{ period: 0, startS: 0, firstN: 0, wantedS: 0 }],
      parts: twoParts,
    });
    await t.db
      .updateTable("streams")
      .set({ wanted_from: 250 })
      .where("id", "=", streamId)
      .execute();
    const broken: Scenario = { steps: [{ stderr: "[mpegts @ 0x1] Invalid data\n" }], exitCode: 1 };
    await streamPullProcessor(await deps({ steps: [] }, broken), FAST).process(job(streamId));
    expect(await h.lastArgv()).toEqual(expect.arrayContaining(["--download-sections", "*250-inf"]));
  });

  it("ends a live stream whose channel went offline, its replay still there to watch", async () => {
    const { streamId } = await watched("live");
    await streamPullProcessor(await deps(OFFLINE, { steps: [fragments(6)] }), FAST).process(
      job(streamId),
    );
    expect(await stream(streamId)).toMatchObject({ state: "ended" });
  });

  it("ends a live stream whose run broke as its channel went offline, rather than failing it", async () => {
    const { streamId } = await watched("live");
    const broken: Scenario = { steps: [{ stderr: "[hls @ 0x1] HTTP error 404\n" }], exitCode: 1 };
    await streamPullProcessor(await deps(OFFLINE, broken), FAST).process(job(streamId));
    expect(await stream(streamId)).toMatchObject({ state: "ended" });
  });

  it("stops and clears a stream nobody watches, pulling nothing", async () => {
    const { streamId, viewId } = await watched("live");
    await unwatch(viewId);
    const d = await deps({ steps: [{ stderr: "never run\n" }], exitCode: 9 }, { steps: [] });
    await streamPullProcessor(d, FAST).process(job(streamId));
    expect(await stream(streamId)).toMatchObject({ state: "stopped" });
  });

  it("puts a pull cut by the replica's shutdown back in the queue", async () => {
    const { streamId } = await watched("live");
    const d = await deps({ steps: [] }, { steps: [fragments(8), { sleepMs: 10_000 }] });
    const pulls = streamPullProcessor(d, FAST);
    const run = pulls.process(job(streamId));
    await eventually(async () => {
      expect((await parts(streamId)).length).toBeGreaterThan(0);
    });
    pulls.abortAll();
    await expect(run).rejects.toBeInstanceOf(RequeueError);
    expect(await stream(streamId)).toMatchObject({ state: "queued" });
  });

  it("fails a stream after three runs that store nothing, saying why", async () => {
    const { streamId } = await watched("on_demand");
    const ffmpeg: Scenario = {
      steps: [{ stderr: "[mpegts @ 0x1] Invalid data found when processing input\n" }],
      exitCode: 1,
    };
    await streamPullProcessor(await deps({ steps: [] }, ffmpeg), FAST).process(job(streamId));
    expect(await stream(streamId)).toMatchObject({
      state: "failed",
      error_message: "ffmpeg: mpegts: Invalid data found when processing input",
    });
  });

  it("gives up on a pull that stops sending, once the watchdog has seen it three times", async () => {
    const { streamId } = await watched("live");
    await streamPullProcessor(await deps({ steps: [] }, { steps: [{ hang: true }] }), FAST).process(
      job(streamId),
    );
    expect(await stream(streamId)).toMatchObject({
      state: "failed",
      error_message: "the stream stopped sending",
    });
  });

  it("stops writing once another run took the stream over", async () => {
    const { streamId } = await watched("live");
    const d = await deps(
      { steps: [] },
      { steps: [fragments(6), { sleepMs: 500 }, fragments(6), { sleepMs: 10_000 }] },
    );
    const run = streamPullProcessor(d, FAST).process(job(streamId));
    await eventually(async () => {
      expect((await parts(streamId)).length).toBeGreaterThan(0);
    });
    await t.db
      .updateTable("stream_live")
      .set({ run_id: randomUUID() })
      .where("stream_id", "=", streamId)
      .execute();
    await run;
    expect((await stream(streamId)).state).toBe("running");
  });
});
