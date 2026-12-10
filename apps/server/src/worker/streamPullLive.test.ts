import type { Scenario } from "@uroboros/ytdlp/testing";
import { describe, expect, it } from "vitest";
import { busFor } from "../../test/bus.ts";
import { eventually } from "../../test/eventually.ts";
import { fmp4Stream, fragment, initSegment } from "../../test/fmp4.ts";
import { FAST, fragments, job, OFFLINE, probeJson, pullHarness } from "../../test/streamPulls.ts";
import type { MediaStore } from "../storage/index.ts";
import { partialKey } from "../streams/keys.ts";
import { streamPullProcessor } from "./streamPull.ts";

/**
 * A live stream's pull (docs/streams.md): its timeline kept whole across jumps in its source and
 * restarts of its run, and how it ends.
 */

const p = pullHarness();
const { deps, depsWith, parts, periods, stream, unwatch, watched } = p;
const pieces = (id: string) =>
  p.db
    .selectFrom("stream_partials")
    .select(["n", "p", "duration_s", "independent"])
    .where("stream_id", "=", id)
    .orderBy("n")
    .orderBy("p")
    .execute();

/**
 * How long a test waits for a live pull to start again: its run's end, a retry, a probe and a
 * fresh ffmpeg, which a loaded runner can take well past the suite's 5 s for.
 */
const RESTART_MS = 20_000;

/**
 * Waits (up to `RESTART_MS`) for what `check` asserts while the pull `run` goes on, then stops
 * watching and waits for the pull to end; on a failed wait too, so the pull never outlives the
 * test's database. Answers what `check` returned.
 */
async function whileRestarting<T>(
  run: Promise<void>,
  viewId: string,
  check: () => Promise<T>,
): Promise<T> {
  try {
    return await eventually(check, { timeout: RESTART_MS });
  } finally {
    await unwatch(viewId);
    await run;
  }
}

describe("a live stream's pull", () => {
  it("stores each fragment of a live part as a piece, listed before the part is finished", async () => {
    // Low latency (docs/streams.md): a part's fragments come out as its partial segments.
    const { streamId, viewId } = await watched("live");
    const bus = await busFor(p.db);
    const heard: string[] = [];
    bus.on("uroboros_streams", (payload) => heard.push(payload));
    await bus.ready;
    const ytdlp: Scenario = {
      steps: [],
      variants: [
        { whenArg: "--dump-single-json", steps: [{ stdout: await probeJson("is_live") }] },
      ],
    };
    // Three fragments of the first part, then nothing more for a while: none is finished yet.
    const first = fmp4Stream([0, 2, 4], { lasting: 2 }).toString("base64");
    const d = await deps(ytdlp, { steps: [{ stdoutBase64: first }, { sleepMs: 10_000 }] });
    const run = streamPullProcessor(d, FAST).process(job(streamId));
    await eventually(async () => {
      expect(await pieces(streamId)).toEqual([
        { n: 0, p: 0, duration_s: 2, independent: true },
        { n: 0, p: 1, duration_s: 2, independent: true },
        { n: 0, p: 2, duration_s: 2, independent: true },
      ]);
    });
    expect(await parts(streamId)).toEqual([]);
    expect(await p.store.stat(partialKey(streamId, 0, 2))).not.toBeNull();
    await eventually(() => {
      expect(heard.map((m) => JSON.parse(m) as unknown)).toContainEqual({
        stored: streamId,
        n: 0,
        p: 2,
      });
    });
    await unwatch(viewId);
    await run;
    await bus.close();
  });

  it("ends a part on a short piece: Twitch's 2 s keyframes, cut every 0.917 s, make 2 s parts", async () => {
    // Apple's player refuses a piece under 85% of the part target but last in its part.
    const { streamId, viewId } = await watched("live");
    const ytdlp: Scenario = {
      steps: [],
      variants: [
        { whenArg: "--dump-single-json", steps: [{ stdout: await probeJson("is_live") }] },
      ],
    };
    const cuts = [0, 2, 4, 6].flatMap((k) => [
      { t: k, ms: 917, keyframe: true },
      { t: k + 0.917, ms: 917, keyframe: false },
      { t: k + 1.834, ms: 166, keyframe: false },
    ]);
    const stdout = Buffer.concat([
      initSegment([{ id: 1, kind: "vide", timescale: 1000 }]),
      ...cuts.map((c, i) =>
        fragment(i + 1, [
          {
            trackId: 1,
            decodeTime: BigInt(Math.round(c.t * 1000)),
            durations: [c.ms],
            keyframe: c.keyframe,
          },
        ]),
      ),
    ]).toString("base64");
    const d = await deps(ytdlp, { steps: [{ stdoutBase64: stdout }, { sleepMs: 10_000 }] });
    const run = streamPullProcessor(d, FAST).process(job(streamId));
    await eventually(async () => {
      expect((await parts(streamId)).map((g) => [g.n, g.start_s, g.duration_s])).toEqual([
        [0, 0, 2],
        [1, 2, 2],
        [2, 4, 2],
      ]);
    });
    expect((await pieces(streamId)).filter((x) => x.n === 0).map((x) => x.duration_s)).toEqual([
      0.917, 0.917, 0.166,
    ]);
    await unwatch(viewId);
    await run;
  });

  it("takes a part's number again for a run that follows one broken mid-part", async () => {
    // The broken run's pieces of an unfinished part are dropped: the playlist's numbers go on
    // without a hole, the new run's first part taking that number.
    const { streamId } = await watched("live");
    await p.db
      .insertInto("stream_partials")
      .values(
        [0, 1].map((n) => ({
          stream_id: streamId,
          n,
          p: 0,
          duration_s: 2,
          independent: true,
          size_bytes: 1,
        })),
      )
      .execute();
    const ytdlp: Scenario = {
      steps: [],
      variants: [
        { whenArg: "--dump-single-json", steps: [{ stdout: await probeJson("was_live") }] },
      ],
    };
    await streamPullProcessor(await deps(ytdlp, { steps: [fragments(8)] }), FAST).process(
      job(streamId),
    );
    expect((await parts(streamId)).map((s) => s.n)).toEqual([0, 1]);
    expect((await pieces(streamId)).map((s) => [s.n, s.p])).toEqual([
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 0],
      [1, 1],
    ]);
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
    expect(await p.lastArgv()).not.toContain("ffmpeg_o:-copyts -muxdelay 0 -muxpreload 0");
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
      // Fragments lasting the 2 s between them: the jump lands where the last one's frames end.
      stdoutBase64: fmp4Stream([0, 2, 4, 7972, 7974, 7976, 7978], { lasting: 2 }).toString(
        "base64",
      ),
    };
    await streamPullProcessor(await deps(ytdlp, { steps: [jumping] }), FAST).process(job(streamId));
    expect((await parts(streamId)).map((p) => [p.start_s, p.duration_s])).toEqual([
      [0, 6],
      [6, 6],
      [12, 2],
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
    await whileRestarting(run, viewId, async () => {
      expect((await periods(streamId)).length).toBeGreaterThanOrEqual(2);
    });
    const [first, second] = await periods(streamId);
    // The same bytes make the same init: the restart's parts use the first period's.
    expect(second).toMatchObject({ kind: "restart", init_period: first?.init_period });
    const argv = await ffmpeg.argv();
    expect(argv[argv.indexOf("-output_ts_offset") + 1]).toMatch(/^\d+(\.\d+)?$/);
    expect(await stream(streamId)).toMatchObject({ state: "stopped" });
    expect(await parts(streamId)).toEqual([]);
  });

  it("keeps a restarted live pull's init though ffmpeg measured other bitrates", async () => {
    const { streamId, viewId } = await watched("live");
    const ytdlp: Scenario = {
      steps: [],
      variants: [
        { whenArg: "--dump-single-json", steps: [{ stdout: await probeJson("is_live") }] },
      ],
    };
    const at = (bitrate: number) =>
      ({
        stdoutBase64: fmp4Stream([0, 2, 4, 6, 8, 10, 12], { bitrate }).toString("base64"),
      }) as const;
    const ffmpeg: Scenario = {
      steps: [at(161_234)],
      variants: [{ whenArg: "-output_ts_offset", steps: [at(158_765)] }],
    };
    const run = streamPullProcessor(await deps(ytdlp, ffmpeg), FAST).process(job(streamId));
    await whileRestarting(run, viewId, async () => {
      expect((await periods(streamId)).length).toBeGreaterThanOrEqual(2);
    });
    const [first, second] = await periods(streamId);
    expect(second).toMatchObject({ kind: "restart", init_period: first?.init_period });
  });

  it("carries a restarted live pull's parts on exactly where the stored ones end", async () => {
    const { streamId, viewId } = await watched("live");
    const ytdlp: Scenario = {
      steps: [],
      variants: [
        { whenArg: "--dump-single-json", steps: [{ stdout: await probeJson("is_live") }] },
      ],
    };
    // The fake ffmpeg ignores -output_ts_offset: every run starts again at 0.
    const run = streamPullProcessor(await deps(ytdlp, { steps: [fragments(12)] }), FAST).process(
      job(streamId),
    );
    const stored = await whileRestarting(run, viewId, async () => {
      const now = await parts(streamId);
      expect(now.some((p) => p.period === 1)).toBe(true);
      return now;
    });
    const first = stored.filter((p) => p.period === 0);
    const end = Math.max(...first.map((p) => p.start_s + p.duration_s));
    expect(stored.find((p) => p.period === 1)?.start_s).toBeCloseTo(end, 6);
  });

  it("ends a live stream whose channel went offline, its replay still there to watch", async () => {
    const { streamId } = await watched("live");
    await streamPullProcessor(await deps(OFFLINE, { steps: [fragments(6)] }), FAST).process(
      job(streamId),
    );
    expect(await stream(streamId)).toMatchObject({ state: "ended" });
  });

  it("stores a live stream's last part however long storing what came takes", async () => {
    // The watchdog hears the source's silence, not the run's own work: the whole stream comes in
    // one chunk, whose pieces and parts (some sixteen writes) take twice the watchdog's while to
    // store. A watchdog short enough to outlast soon, but past what starting the fakes takes.
    const timings = { ...FAST, watchdogMs: 2000 };
    const { streamId } = await watched("live");
    const d = await deps(OFFLINE, { steps: [fragments(20)] });
    const slow: MediaStore = {
      ...d.store,
      async putBytes(key, bytes, type) {
        await new Promise((resolve) => setTimeout(resolve, timings.watchdogMs / 8));
        await d.store.putBytes(key, bytes, type);
      },
    };
    await streamPullProcessor({ ...d, store: slow }, timings).process(job(streamId));
    expect((await parts(streamId)).map((part) => [part.start_s, part.duration_s])).toEqual([
      [0, 6],
      [6, 6],
      [12, 6],
      [18, 3],
    ]);
    expect(await stream(streamId)).toMatchObject({ state: "ended" });
  });

  it("rides out a store that refuses connections for a while, in the same run", async () => {
    // A store that can't be reached (RustFS restarting) refuses a few writes, then takes them: the
    // run waits for it rather than breaking, starting again and losing a part.
    const { streamId } = await watched("live");
    const d = await deps(OFFLINE, { steps: [fragments(20)] });
    let refusals = 3;
    const flaky: MediaStore = {
      ...d.store,
      async putBytes(key, bytes, type) {
        if (refusals-- > 0) {
          throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:9000"), {
            code: "ECONNREFUSED",
          });
        }
        await d.store.putBytes(key, bytes, type);
      },
    };
    await streamPullProcessor({ ...d, store: flaky }, FAST).process(job(streamId));
    expect((await parts(streamId)).map((part) => [part.start_s, part.duration_s])).toEqual([
      [0, 6],
      [6, 6],
      [12, 6],
      [18, 3],
    ]);
    expect(await periods(streamId)).toHaveLength(1);
    expect(await stream(streamId)).toMatchObject({ state: "ended" });
  });

  it("ends a live stream whose run broke as its channel went offline, rather than failing it", async () => {
    const { streamId } = await watched("live");
    const broken: Scenario = { steps: [{ stderr: "[hls @ 0x1] HTTP error 404\n" }], exitCode: 1 };
    await streamPullProcessor(await deps(OFFLINE, broken), FAST).process(job(streamId));
    expect(await stream(streamId)).toMatchObject({ state: "ended" });
  });
});
