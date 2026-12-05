import { fixture, FakeRun, type Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll } from "vitest";
import type { StreamMode } from "../src/db/streamsSchema.ts";
import type { MediaStore } from "../src/storage/index.ts";
import { createView } from "../src/streams/views.ts";
import type { WorkerDeps } from "../src/worker/deps.ts";
import type { StreamTimings } from "../src/worker/streamPull.ts";
import { signedIn } from "./auth.ts";
import { fmp4Stream } from "./fmp4.ts";
import { linkView, seedStream } from "./streams.ts";
import { TestDb } from "./testDb.ts";
import { workerHarness } from "./workerDeps.ts";

/** Streams' pulls under test (docs/streams.md): fake yt-dlp and ffmpeg runs, and watched streams. */

export const FAST: StreamTimings = {
  checkMs: 50,
  // Past anything starting a run takes. The watchdog counts from the run's start, so its fakes
  // starting (yt-dlp, then ffmpeg, which reads it to its end first) is silence too: on a loaded CI
  // runner that took past 400 ms, and runs that were fine stalled three times and failed with
  // nothing stored. The tests of a stall set a short one of their own.
  watchdogMs: 5000,
  restartDelaysMs: [50, 50, 50],
  evictGraceMs: 60_000,
  // A store out of reach is waited for briefly: the tests of it refuse a few writes.
  storeRetryMs: 2000,
  storeRetryFirstMs: 10,
  target: 6,
  // No ramp: every part 6 s, as most tests count them; the ramp's own test sets it.
  rampFrom: 6,
};

/**
 * fMP4 with a keyframe every 2 s from 0 up to `last`, as the fake ffmpeg's stdout; at `scenes`, an
 * I-frame flagged as one that isn't an IDR.
 */
export const fragments = (last: number, scenes?: number[]) =>
  ({
    stdoutBase64: fmp4Stream(
      Array.from({ length: last / 2 + 1 }, (_, i) => i * 2),
      scenes === undefined ? {} : { scenes },
    ).toString("base64"),
  }) as const;

/** yt-dlp's probe JSON for the fixture video, live or not. */
export async function probeJson(liveStatus: string): Promise<string> {
  const raw = JSON.parse(await fixture("probe-video.json")) as Record<string, unknown>;
  return JSON.stringify({ ...raw, live_status: liveStatus, format_id: "134+140" });
}

export const twoParts = [
  { n: 0, period: 0, startS: 0, durationS: 6 },
  { n: 1, period: 0, startS: 6, durationS: 6 },
];

/** yt-dlp asked about a Twitch channel that went offline. */
export const OFFLINE: Scenario = {
  steps: [],
  variants: [
    {
      whenArg: "--dump-single-json",
      steps: [{ stderr: "ERROR: [twitch:stream] somebody: The channel is not currently live\n" }],
      exitCode: 1,
    },
  ],
};

export const job = (streamId: string, from?: number) => ({
  data: from === undefined ? { streamId } : { streamId, from },
  signal: new AbortController().signal,
});

/** `ffmpeg`, every way it may run, reading its input to its end before anything else. */
function readingFirst(ffmpeg: Scenario): Scenario {
  const first = (steps: Scenario["steps"]): Scenario["steps"] => [{ pipeStdin: true }, ...steps];
  return {
    ...ffmpeg,
    steps: first(ffmpeg.steps),
    ...(ffmpeg.variants === undefined
      ? {}
      : { variants: ffmpeg.variants.map((v) => ({ ...v, steps: first(v.steps) })) }),
  };
}

/** A database, worker deps and fakes for one test file, made before and closed after its tests. */
export function pullHarness() {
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

  /** A fake run of `scenario`, closed with the harness. */
  const fake = async (scenario: Scenario) => {
    const run = await FakeRun.create(scenario);
    fakes.push(run);
    return run;
  };
  /**
   * Deps whose yt-dlp replays `ytdlp` and whose ffmpeg (the pull's) replays `ffmpeg`, after reading
   * what yt-dlp sends until it ends, as ffmpeg does: the pull stops yt-dlp once ffmpeg exits, so a
   * fake ffmpeg that didn't wait could stop a yt-dlp still starting, before it ran at all.
   */
  const depsWith = async (ytdlp: Scenario, ffmpeg: Scenario) => {
    const run = await fake(readingFirst(ffmpeg));
    return { d: { ...(await h.deps(ytdlp)), ffmpeg: run.options } as WorkerDeps, ffmpeg: run };
  };
  /** A watched stream seeded with `o`; its view's id too. */
  const watchedWith = async (o: Parameters<typeof seedStream>[2]) => {
    const me = await signedIn(t.db, { username: `pl${String(++n)}` });
    const viewId = await createView(t.db, me.userId, "https://video.example/x");
    const streamId = await seedStream(t.db, store, o);
    await linkView(t.db, viewId, streamId);
    return { streamId, viewId };
  };
  return {
    get db() {
      return t.db;
    },
    get store() {
      return store;
    },
    lastArgv: () => h.lastArgv(),
    /** A file the latest fake yt-dlp saved with a `copyArgFile` step (null: none). */
    lastCopied: (name: string) => h.lastCopied(name),
    fake,
    depsWith,
    deps: async (ytdlp: Scenario, ffmpeg: Scenario) => (await depsWith(ytdlp, ffmpeg)).d,
    watchedWith,
    /** A watched stream in `mode`, queued with nothing pulled yet; its view's id too. */
    watched: (mode: StreamMode) => watchedWith({ mode, state: "queued" }),
    stream: (id: string) =>
      t.db.selectFrom("streams").selectAll().where("id", "=", id).executeTakeFirstOrThrow(),
    periods: (id: string) =>
      t.db
        .selectFrom("stream_periods")
        .selectAll()
        .where("stream_id", "=", id)
        .orderBy("period")
        .execute(),
    parts: (id: string) =>
      t.db
        .selectFrom("stream_segments")
        .selectAll()
        .where("stream_id", "=", id)
        .orderBy("n")
        .execute(),
    unwatch: (viewId: string) =>
      t.db
        .updateTable("stream_view_live")
        .set({ alive_until: new Date(0) })
        .where("view_id", "=", viewId)
        .execute(),
  };
}
