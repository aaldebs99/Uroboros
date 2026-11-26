import type { Scenario } from "@uroboros/ytdlp/testing";
import { describe, expect, it } from "vitest";
import { eventually } from "../../test/eventually.ts";
import { fmp4Stream } from "../../test/fmp4.ts";
import { FAST, fragments, job, OFFLINE, probeJson, pullHarness } from "../../test/streamPulls.ts";
import { streamPullProcessor } from "./streamPull.ts";

/**
 * A live stream's pull (docs/streams.md): its timeline kept whole across jumps in its source and
 * restarts of its run, and how it ends.
 */

const p = pullHarness();
const { deps, depsWith, parts, periods, stream, unwatch, watched } = p;

describe("a live stream's pull", () => {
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
    await eventually(async () => {
      expect((await periods(streamId)).length).toBeGreaterThanOrEqual(2);
    });
    await unwatch(viewId);
    await run;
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
    await eventually(async () => {
      expect((await parts(streamId)).some((p) => p.period === 1)).toBe(true);
    });
    const stored = await parts(streamId);
    await unwatch(viewId);
    await run;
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

  it("ends a live stream whose run broke as its channel went offline, rather than failing it", async () => {
    const { streamId } = await watched("live");
    const broken: Scenario = { steps: [{ stderr: "[hls @ 0x1] HTTP error 404\n" }], exitCode: 1 };
    await streamPullProcessor(await deps(OFFLINE, broken), FAST).process(job(streamId));
    expect(await stream(streamId)).toMatchObject({ state: "ended" });
  });
});
