import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fixture, type Step } from "@uroboros/ytdlp/testing";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { testBus } from "../../test/bus.ts";
import { eventually } from "../../test/eventually.ts";
import { downloadScenario, downloadStates, fetchJob, queuedFetch } from "../../test/fetchJobs.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { createApp } from "../api/app.ts";
import { downloadRows, toDownloads } from "../downloads/serialize.ts";
import type { WorkerDeps } from "./deps.ts";
import { createCancelRegistry, fetchProcessor } from "./fetch.ts";

/**
 * A video's details and thumbnail while it still downloads (docs/downloads.md "Live progress"):
 * yt-dlp has written both by the time it downloads, and the Library's tile for it shows them.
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

const user = (): Promise<SignedIn> => signedIn(testDb.db, { username: `ed${String(++n)}` });
const DETAILS = { title: "Big Buck Bunny", channel: "Blender", channel_id: "UC1", duration: 596 };

/** A download that stops after its first progress line until `go()`; `sidecars` are its files. */
async function held(name: string, sidecars?: Step[]) {
  const go = join(h.root, `${name}.go`);
  const whole = await downloadScenario([], DETAILS);
  const transcript = JSON.parse(await fixture("download-clip.json")) as { stdout: string };
  const [first, ...rest] = transcript.stdout.split("\n");
  const isSidecar = (s: Step) => "writeFile" in s && s.writeFile !== "clip.mp4";
  const deps = await h.deps({
    steps: [
      ...(sidecars ?? whole.steps.filter(isSidecar)),
      { stdout: `${first ?? ""}\n` },
      { waitForFile: go },
      ...whole.steps.filter((s) => !("stdout" in s)),
      { stdout: rest.join("\n") },
    ],
  });
  return { deps, go: () => writeFile(go, "") };
}

const run = (deps: WorkerDeps, data: Awaited<ReturnType<typeof queuedFetch>>) =>
  fetchProcessor(deps, createCancelRegistry())(fetchJob(data));

const shown = async (u: SignedIn) =>
  (await toDownloads(h.ctx, await downloadRows(testDb.db, { userId: u.userId, active: true })))[0];

const thumbnailOf = (s: SignedIn, deps: WorkerDeps, id: string) =>
  asUser(
    createApp(
      {
        db: testDb.db,
        version: "t",
        logger: pino({ level: "silent" }),
        store: deps.store,
        downloads: h.ctx,
      },
      { webDist: null },
    ),
    s,
  ).request(`/api/downloads/${id}/thumbnail`);

describe("a video still downloading", () => {
  it("has its channel, length and thumbnail, for its owner alone, and tells open pages", async () => {
    const [a, b] = [await user(), await user()];
    const data = await queuedFetch(testDb.db, "early-1", [a]);
    expect(await shown(a)).toMatchObject({ state: "queued", audioOnly: false, video: null });
    const bus = testBus(testDb);
    await bus.ready;
    let told = 0;
    bus.on("uroboros_downloads", (payload) => {
      if ((JSON.parse(payload) as { kind: string }).kind === "state") told++;
    });
    const { deps, go } = await held("early-1");
    const done = run(deps, data);
    await eventually(async () => {
      expect((await shown(a))?.video?.thumbnailUrl).toMatch(/\/thumbnail\?v=/);
    });
    const d = await shown(a);
    expect(d).toMatchObject({
      state: "running",
      video: { channel: "Blender", duration: 596 },
    });
    const res = await thumbnailOf(a, deps, d?.id ?? "");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(await res.text()).toBe("jpeg");
    expect((await thumbnailOf(b, deps, d?.id ?? "")).status).toBe(404);
    // Running, then its details.
    await eventually(() => {
      expect(told).toBe(2);
      return Promise.resolve();
    });
    await go();
    await done;
    expect((await downloadStates(testDb.db, "early-1"))[0]?.state).toBe("done");
    await bus.close();
  });

  it("waits for the thumbnail to be converted, which yt-dlp reports before the download", async () => {
    const u = await user();
    const data = await queuedFetch(testDb.db, "early-5", [u]);
    const whole = await downloadScenario([], DETAILS);
    const file = (name: string) =>
      whole.steps.filter((s) => "writeFile" in s && s.writeFile === name);
    const { deps, go } = await held("early-5", [
      ...file("{{infoDir}}/clip.info.json"),
      { writeFile: "clip.webp", content: "webp" },
      {
        stderr: `[uroboros]\tpostprocess\t"clip"\t{"status": "started", "postprocessor": "ThumbnailsConvertor"}\n`,
      },
      { sleepMs: 300 },
      ...file("clip.jpg"),
    ]);
    const done = run(deps, data);
    await eventually(async () => {
      expect((await shown(u))?.progress?.phase).toBe("downloading");
      expect((await shown(u))?.video?.thumbnailUrl).toMatch(/\/thumbnail\?v=/);
    });
    await go();
    await done;
  });

  it("goes on without a thumbnail its site gave none, or details that can't be read", async () => {
    const u = await user();
    const data = await queuedFetch(testDb.db, "early-2", [u]);
    const { deps, go } = await held("early-2", [
      { writeFile: "clip.info.json", content: "not json" },
    ]);
    const done = run(deps, data);
    await eventually(async () => {
      expect((await shown(u))?.state).toBe("running");
    });
    expect((await shown(u))?.video).toBeNull();
    await go();
    await done;
    expect((await downloadStates(testDb.db, "early-2"))[0]?.state).toBe("done");
  });

  it("answers 404 for a download with no thumbnail yet", async () => {
    const u = await user();
    await queuedFetch(testDb.db, "early-3", [u]);
    const { deps } = await held("early-3");
    const id = (await shown(u))?.id ?? "";
    expect((await thumbnailOf(u, deps, id)).status).toBe(404);
  });

  it("keeps the details and thumbnail a video in the library already has", async () => {
    const u = await user();
    const data = await queuedFetch(testDb.db, "early-4", [u]);
    const { deps, go } = await held("early-4");
    const file = join(h.root, "kept.jpg");
    await writeFile(file, "kept");
    await deps.store.put("media/kept/thumbnail.jpg", file, "image/jpeg");
    await testDb.db
      .insertInto("media")
      .values({
        extractor: "generic",
        video_id: "early-4",
        title: "Kept",
        channel: "Kept channel",
        thumbnail_key: "media/kept/thumbnail.jpg",
      })
      .execute();
    const done = run(deps, data);
    await eventually(async () => {
      expect((await shown(u))?.progress?.phase).toBe("downloading");
    });
    // Time for a filing that shouldn't happen to land.
    await new Promise((later) => setTimeout(later, 200));
    expect(
      await testDb.db
        .selectFrom("media")
        .select(["channel", "thumbnail_key"])
        .where("extractor", "=", "generic")
        .where("video_id", "=", "early-4")
        .executeTakeFirstOrThrow(),
    ).toEqual({ channel: "Kept channel", thumbnail_key: "media/kept/thumbnail.jpg" });
    await go();
    await done;
  });
});

describe("a download in a channel its owner hides from the library", () => {
  const hide = (u: SignedIn, extractor: string, value: string) =>
    testDb.db
      .insertInto("hidden_channels")
      .values({ user_id: u.userId, extractor, kind: "id", value })
      .execute();
  const media = (videoId: string) =>
    testDb.db
      .insertInto("media")
      .values({ extractor: "generic", video_id: videoId, channel: "Blender", channel_id: "UC1" })
      .returning("id")
      .executeTakeFirstOrThrow();

  it("is hidden for them alone, though the channel has no video in their library", async () => {
    const [a, b] = [await user(), await user()];
    await queuedFetch(testDb.db, "hid-1", [a, b]);
    await media("hid-1");
    await hide(a, "generic", "UC1");
    expect(await shown(a)).toMatchObject({ hidden: true, video: { channel: "Blender" } });
    expect(await shown(b)).toMatchObject({ hidden: false, video: { channel: "Blender" } });
  });

  it("counts as hidden until its channel is known, once they hide any", async () => {
    const [a, b] = [await user(), await user()];
    await queuedFetch(testDb.db, "hid-2", [a, b]);
    await hide(a, "generic", "UC-other");
    expect(await shown(a)).toMatchObject({ hidden: true, video: null });
    expect(await shown(b)).toMatchObject({ hidden: false, video: null });
    await media("hid-2");
    expect(await shown(a)).toMatchObject({ hidden: false });
  });

  it("goes by the channel they moved the video to", async () => {
    const a = await user();
    await queuedFetch(testDb.db, "hid-3", [a]);
    const { id } = await media("hid-3");
    await testDb.db
      .insertInto("media_edits")
      .values({
        user_id: a.userId,
        media_id: id,
        channel: "Mine",
        channel_extractor: "youtube",
        channel_id: "UC9",
      })
      .execute();
    await hide(a, "generic", "UC1");
    expect(await shown(a)).toMatchObject({ hidden: false, video: { channel: "Mine" } });
    await hide(a, "youtube", "UC9");
    expect(await shown(a)).toMatchObject({ hidden: true });
  });
});
