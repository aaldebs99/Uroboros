import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture, type Scenario } from "@uroboros/ytdlp/testing";
import { describe, expect, it } from "vitest";
import { eventually } from "../../test/eventually.ts";
import {
  FAST,
  fragments,
  job,
  OFFLINE,
  probeJson,
  pullHarness,
  twoParts,
} from "../../test/streamPulls.ts";
import { RequeueError } from "../jobs/errors.ts";
import type { MediaStore } from "../storage/index.ts";
import { TEST_PLAN } from "../../test/streams.ts";
import { segmentKey } from "../streams/keys.ts";
import { playlistParts } from "../streams/parts.ts";
import { streamPullProcessor } from "./streamPull.ts";

/**
 * A stream's pull (docs/streams.md): yt-dlp piped into ffmpeg, cut into parts while watched. A live
 * stream's restarts and endings are in streamPullLive.test.ts.
 */

const p = pullHarness();
const { deps, parts, periods, stream, unwatch, watched, watchedWith } = p;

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
    expect(await p.store.stat(segmentKey(streamId, 3))).not.toBeNull();
    expect(await stream(streamId)).toMatchObject({ state: "ended", target_seconds: 6 });
    // The master playlist names what the parts carry, as ffprobe reads the first one.
    expect((await stream(streamId)).plan).toMatchObject({
      codecs: ["avc1.f4000d", "mp4a.40.2"],
      width: 320,
      height: 240,
    });
    expect(await p.lastArgv()).toContain(
      "ffmpeg_o:-copyts -start_at_zero -muxdelay 0 -muxpreload 0 -f mpegts",
    );
    // Its playlist lists whole parts alone: no pieces, which only a live stream's lists.
    const pieces = await p.db
      .selectFrom("stream_partials")
      .select("n")
      .where("stream_id", "=", streamId)
      .execute();
    expect(pieces).toEqual([]);
  });

  it("has yt-dlp hand AV1 over as Matroska, and pulls that codec alone", async () => {
    // MPEG-TS can't carry AV1 or VP9; the pull asks only for the codec its probe picked, so a
    // fresh extraction can't hand over another its pipe can't carry.
    const plan = { ...TEST_PLAN, codecs: ["av01.0.13M.08", "mp4a.40.2"] };
    const { streamId } = await watchedWith({ mode: "on_demand", state: "queued", plan });
    const { d, ffmpeg } = await p.depsWith({ steps: [] }, { steps: [fragments(8)] });
    await streamPullProcessor(d, FAST).process(job(streamId));
    const argv = await p.lastArgv();
    expect(argv).toContain("ffmpeg_o:-copyts -start_at_zero -muxdelay 0 -muxpreload 0 -f matroska");
    expect(argv[argv.indexOf("--format") + 1]).toMatch(/^bv\*\[vcodec~=\?'\^\(av01\)'\]/);
    const read = await ffmpeg.argv();
    expect(read.slice(read.indexOf("-f"), read.indexOf("-f") + 2)).toEqual(["-f", "matroska"]);
  });

  it("ramps a video on demand's first parts up from 1 s, and keeps a live stream's at 6 s", async () => {
    const ramped = { ...FAST, rampFrom: 1 };
    const spansOf = async (id: string) =>
      (await parts(id)).map((part) => [part.start_s, part.duration_s]);
    const onDemand = await watched("on_demand");
    await streamPullProcessor(
      await deps({ steps: [] }, { steps: [fragments(20)] }),
      ramped,
    ).process(job(onDemand.streamId));
    expect(await spansOf(onDemand.streamId)).toEqual([
      [0, 2],
      [2, 2],
      [4, 4],
      [8, 6],
      [14, 6],
      [20, 1],
    ]);
    // Never longer than the target, which the playlist states.
    expect(await stream(onDemand.streamId)).toMatchObject({ target_seconds: 6 });
    const live = await watched("live");
    await streamPullProcessor(await deps(OFFLINE, { steps: [fragments(20)] }), ramped).process(
      job(live.streamId),
    );
    expect(await spansOf(live.streamId)).toEqual([
      [0, 6],
      [6, 6],
      [12, 6],
      [18, 3],
    ]);
  });

  it("starts parts only at IDRs, not at the scene cuts YouTube flags as keyframes", async () => {
    const { streamId } = await watched("on_demand");
    const d = await deps({ steps: [] }, { steps: [fragments(12, [6])] });
    await streamPullProcessor(d, FAST).process(job(streamId));
    const spans = (await parts(streamId)).map((part) => [part.start_s, part.duration_s]);
    expect(spans).toEqual([
      [0, 8],
      [8, 5],
    ]);
  });

  /** A pull job carrying its probe's answer, trusted until `until`. */
  const withReplay = (streamId: string, until = Date.now() + 3_600_000) => ({
    data: {
      streamId,
      replay: {
        info: {
          id: "x",
          extractor: "youtube",
          formats: [{ format_id: "18", url: "https://m/18" }],
        },
        until,
      },
    },
    signal: new AbortController().signal,
  });

  it("loads its probe's answer for its first run and its jumps, extracting the link no more", async () => {
    const { streamId, viewId } = await watched("on_demand");
    const d = await deps({ steps: [] }, { steps: [fragments(12), { sleepMs: 10_000 }] });
    const pulls = streamPullProcessor(d, FAST);
    const run = pulls.process(withReplay(streamId));
    await eventually(async () => {
      expect((await parts(streamId)).length).toBeGreaterThan(0);
    });
    expect(await p.lastArgv()).toContain("--load-info-json");
    expect(await p.lastArgv()).not.toContain("--");
    await p.db
      .updateTable("streams")
      .set({ wanted_from: 100 })
      .where("id", "=", streamId)
      .execute();
    pulls.wake(streamId);
    await eventually(async () => {
      expect((await periods(streamId)).map((p) => p.kind)).toEqual(["start", "jump"]);
    });
    expect(await p.lastArgv()).toEqual(
      expect.arrayContaining(["--load-info-json", "--download-sections", "*100-inf"]),
    );
    await unwatch(viewId);
    pulls.wake(streamId);
    await run;
  });

  it("extracts the link again at once when its kept answer fails it, failing nothing", async () => {
    const { streamId } = await watched("on_demand");
    const refused: Scenario = {
      steps: [],
      variants: [
        {
          whenArg: "--load-info-json",
          steps: [{ stderr: "ERROR: unable to download video data: HTTP Error 403: Forbidden\n" }],
          exitCode: 1,
        },
      ],
    };
    const d = await deps(refused, { steps: [fragments(12)] });
    await streamPullProcessor(d, FAST).process(withReplay(streamId));
    expect(await p.lastArgv()).not.toContain("--load-info-json");
    expect(await stream(streamId)).toMatchObject({ state: "ended", error_message: null });
  });

  it("doesn't load an answer past its time, extracting the link instead", async () => {
    const { streamId } = await watched("on_demand");
    const d = await deps({ steps: [] }, { steps: [fragments(6)] });
    await streamPullProcessor(d, FAST).process(withReplay(streamId, Date.now() - 1000));
    expect(await p.lastArgv()).not.toContain("--load-info-json");
    expect((await p.lastArgv()).at(-2)).toBe("--");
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
    const ffprobe = await p.fake({ steps: [{ stdout: JSON.stringify(probe) }] });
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

  it("jumps a video on demand where wanted, dropping the period it left", async () => {
    const { streamId, viewId } = await watched("on_demand");
    const d = await deps({ steps: [] }, { steps: [fragments(12), { sleepMs: 10_000 }] });
    const run = streamPullProcessor(d, FAST).process(job(streamId));
    await eventually(async () => {
      expect((await parts(streamId)).length).toBeGreaterThan(0);
    });
    await p.db
      .updateTable("streams")
      .set({ wanted_from: 100 })
      .where("id", "=", streamId)
      .execute();
    await eventually(async () => {
      expect((await periods(streamId)).map((p) => p.kind)).toEqual(["start", "jump"]);
    });
    expect(await p.lastArgv()).toEqual(expect.arrayContaining(["--download-sections", "*100-inf"]));
    // The period it left goes once the jump's first part is stored, a moment after its period.
    await eventually(async () => {
      const left = (await parts(streamId)).filter((p) => p.period === 0);
      expect(left.every((p) => p.evicted_at !== null)).toBe(true);
    });
    await unwatch(viewId);
    await run;
  });

  it("hears a jump at once when told, not on its next look", async () => {
    const { streamId, viewId } = await watched("on_demand");
    const d = await deps({ steps: [] }, { steps: [fragments(12), { sleepMs: 10_000 }] });
    // Its own look would come only after a minute: only being told can move it in time.
    const pulls = streamPullProcessor(d, { ...FAST, checkMs: 60_000 });
    const run = pulls.process(job(streamId));
    await eventually(async () => {
      expect((await parts(streamId)).length).toBeGreaterThan(0);
    });
    await p.db
      .updateTable("streams")
      .set({ wanted_from: 100 })
      .where("id", "=", streamId)
      .execute();
    pulls.wake(streamId);
    await eventually(async () => {
      expect((await periods(streamId)).map((p) => p.kind)).toEqual(["start", "jump"]);
    });
    await unwatch(viewId);
    pulls.wake(streamId);
    await run;
  });

  it("starts a jump it was queued for, on a stream whose pull had ended", async () => {
    const { streamId } = await watched("on_demand");
    await streamPullProcessor(await deps({ steps: [] }, { steps: [fragments(6)] }), FAST).process(
      job(streamId, 250),
    );
    expect(await p.lastArgv()).toEqual(expect.arrayContaining(["--download-sections", "*250-inf"]));
    expect((await periods(streamId)).map((p) => p.kind)).toEqual(["jump"]);
  });

  it("lets yt-dlp start, however slowly, before the fake ffmpeg ends and so stops it", async () => {
    const { streamId } = await watched("on_demand");
    // Where a jump leaves its stream (jumpTo): a run that stalls on a loaded replica and goes on
    // starts there again, not at 0.
    await p.db
      .updateTable("streams")
      .set({ wanted_from: 250 })
      .where("id", "=", streamId)
      .execute();
    const d = await deps({ steps: [] }, { steps: [fragments(6)] });
    // A loaded replica (a busy CI run): yt-dlp takes 250 ms to start.
    const slow = join(await mkdtemp(join(tmpdir(), "uroboros-slow-start-")), "slow.cjs");
    await writeFile(slow, "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);");
    const ytdlp = { ...d.ytdlp, env: { ...d.ytdlp.env, NODE_OPTIONS: `--require ${slow}` } };
    await streamPullProcessor({ ...d, ytdlp }, FAST).process(job(streamId, 250));
    expect(await p.lastArgv()).toEqual(expect.arrayContaining(["--download-sections", "*250-inf"]));
  });

  it("makes a jump asked for while no pull ran, on a stream whose pull had ended", async () => {
    const { streamId } = await watchedWith({
      mode: "on_demand",
      state: "queued",
      periods: [{ period: 0, startS: 0, firstN: 0, wantedS: 0 }],
      parts: twoParts,
    });
    await p.db
      .updateTable("streams")
      .set({ wanted_from: 250 })
      .where("id", "=", streamId)
      .execute();
    await streamPullProcessor(await deps({ steps: [] }, { steps: [fragments(6)] }), FAST).process(
      job(streamId),
    );
    expect(await p.lastArgv()).toEqual(expect.arrayContaining(["--download-sections", "*250-inf"]));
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
          const now = await playlistParts(p.db, streamId, "on_demand");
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
    await p.db
      .updateTable("streams")
      .set({ wanted_from: 250 })
      .where("id", "=", streamId)
      .execute();
    const broken: Scenario = { steps: [{ stderr: "[mpegts @ 0x1] Invalid data\n" }], exitCode: 1 };
    await streamPullProcessor(await deps({ steps: [] }, broken), FAST).process(job(streamId));
    expect(await p.lastArgv()).toEqual(expect.arrayContaining(["--download-sections", "*250-inf"]));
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
    // Its players play on while another replica takes the pull on: the page keeps them.
    expect(await stream(streamId)).toMatchObject({ state: "running" });
  });

  it("puts a pull cut before its first part back as queued", async () => {
    const { streamId } = await watched("live");
    const d = await deps({ steps: [] }, { steps: [{ sleepMs: 10_000 }] });
    const pulls = streamPullProcessor(d, FAST);
    const run = pulls.process(job(streamId));
    await eventually(async () => {
      expect(await stream(streamId)).toMatchObject({ state: "starting" });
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
    // A short watchdog, to see the stall soon: a run whose start is slow stalls just the same.
    const stalling = { ...FAST, watchdogMs: 400 };
    await streamPullProcessor(
      await deps({ steps: [] }, { steps: [{ hang: true }] }),
      stalling,
    ).process(job(streamId));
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
    await p.db
      .updateTable("stream_live")
      .set({ run_id: randomUUID() })
      .where("stream_id", "=", streamId)
      .execute();
    await run;
    expect((await stream(streamId)).state).toBe("running");
  });
});
