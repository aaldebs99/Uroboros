import { FakeRun, type Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { eventually } from "../../test/eventually.ts";
import { downloadScenario, downloadStates, fetchJob, queuedFetch } from "../../test/fetchJobs.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { createCancelRegistry, fetchProcessor } from "./fetch.ts";

/**
 * A downloaded video its site gave no thumbnail or length (docs/library.md "Thumbnail and
 * length"): a frame of it is its thumbnail, and its file's length is its own.
 */

let testDb: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let n = 0;

beforeAll(async () => {
  testDb = await TestDb.create();
  h = await workerHarness(testDb.db, 1);
});
afterAll(async () => {
  await h.close();
  await testDb.close();
});

const user = (): Promise<SignedIn> => signedIn(testDb.db, { username: `ft${String(++n)}` });
const queued = (videoId: string, users: SignedIn[]) => queuedFetch(testDb.db, videoId, users);
const job = fetchJob;
const states = (videoId: string) => downloadStates(testDb.db, videoId);

describe("a video its site gave no thumbnail or length", () => {
  const JPEG = Buffer.from("ffd8ffe000104a464946", "hex");
  const ffmpegs: FakeRun[] = [];
  afterAll(async () => {
    await Promise.all(ffmpegs.splice(0).map((r) => r.close()));
  });

  /** Deps whose yt-dlp writes the clip and its details but no thumbnail, and whose ffmpeg runs `ffmpeg`. */
  async function depsWith(ffmpeg: Scenario) {
    const download = await downloadScenario();
    const steps = download.steps.filter((s) => !("writeFile" in s && s.writeFile === "clip.jpg"));
    const run = await FakeRun.create(ffmpeg);
    ffmpegs.push(run);
    return {
      deps: { ...(await h.deps({ ...download, steps })), ffmpeg: run.options },
      ffmpeg: run,
    };
  }

  const mediaOf = (videoId: string) =>
    testDb.db
      .selectFrom("media")
      .select(["duration", "thumbnail_key", "thumbnail_bytes"])
      .where("video_id", "=", videoId)
      .executeTakeFirstOrThrow();

  it("takes a frame a tenth of the way in as its thumbnail, and its file's length", async () => {
    const data = await queued("frame-1", [await user()]);
    const { deps, ffmpeg } = await depsWith({ steps: [{ stdoutBase64: JPEG.toString("base64") }] });
    await fetchProcessor(deps, createCancelRegistry())(job(data));
    const media = await mediaOf("frame-1");
    // The clip's details (info-clip.json) give no length; ffprobe's is 3 s.
    expect(media).toMatchObject({ duration: 3, thumbnail_bytes: String(JPEG.length) });
    expect(media.thumbnail_key).toMatch(/\/thumbnail\.jpg$/);
    const argv = await ffmpeg.argv();
    expect(argv.slice(argv.indexOf("-ss"), argv.indexOf("-ss") + 2)).toEqual(["-ss", "0.300"]);
    // Not a recording: yt-dlp ran once, the details never asked again.
    expect(await h.lastArgvs()).toHaveLength(1);
  });

  it("stores nothing when cancelled while the frame is taken", async () => {
    const data = await queued("frame-cancel", [await user()]);
    const { deps, ffmpeg } = await depsWith({ steps: [{ hang: true }] });
    const registry = createCancelRegistry();
    const running = fetchProcessor(deps, registry)(job(data));
    // ffmpeg has started on the frame.
    await eventually(async () => {
      expect(await ffmpeg.argv()).toContain("-ss");
    });
    await testDb.db
      .updateTable("downloads")
      .set({ state: "cancelled" })
      .where("video_id", "=", "frame-cancel")
      .execute();
    registry.cancel(data.fetchKey);
    await expect(running).resolves.toBeUndefined();
    expect(await states("frame-cancel")).toMatchObject([{ state: "cancelled" }]);
    const renditions = await testDb.db
      .selectFrom("renditions as r")
      .innerJoin("media as m", "m.id", "r.media_id")
      .select("r.id")
      .where("m.video_id", "=", "frame-cancel")
      .execute();
    expect(renditions).toEqual([]);
  });

  it("is stored without its frame when a shutdown cuts the frame short", async () => {
    const data = await queued("frame-shutdown", [await user()]);
    const { deps, ffmpeg } = await depsWith({ steps: [{ hang: true }] });
    const registry = createCancelRegistry();
    const running = fetchProcessor(deps, registry)(job(data));
    await eventually(async () => {
      expect(await ffmpeg.argv()).toContain("-ss");
    });
    registry.abortAll();
    // The video is in: not sent back to be downloaded again for its thumbnail.
    await expect(running).resolves.toBeUndefined();
    expect((await states("frame-shutdown")).map((s) => s.state)).toEqual(["done"]);
    expect(await mediaOf("frame-shutdown")).toMatchObject({ thumbnail_key: null });
  });

  it("is stored without a thumbnail when no frame can be taken", async () => {
    const data = await queued("frame-2", [await user()]);
    const { deps } = await depsWith({
      steps: [{ stderr: "Invalid data found when processing input\n" }],
      exitCode: 1,
    });
    await fetchProcessor(deps, createCancelRegistry())(job(data));
    expect((await states("frame-2")).map((s) => s.state)).toEqual(["done"]);
    expect(await mediaOf("frame-2")).toMatchObject({ thumbnail_key: null, thumbnail_bytes: null });
  });
});
