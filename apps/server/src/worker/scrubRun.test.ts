import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fixture, type FakeRun, type Scenario } from "@uroboros/ytdlp/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { seedEntry } from "../../test/library.ts";
import { scrubArgvs, withScrub } from "../../test/scrubFake.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import type { PreviewJob } from "../downloads/queues.ts";
import { previewKey } from "../previews/queue.ts";
import { scrubSheetKey } from "../previews/scrub.ts";
import { previewProcessor } from "./previewRun.ts";

/** Scrub previews (docs/library.md "Scrub previews"), made by the hover preview's job. */

let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db, 1);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

/** A media with a stored video (an H.264 rendition of the probe fixture, 320x240 and 3 s). */
async function storedVideo(): Promise<string> {
  const me = await signedIn(t.db, { username: `sc${String(++n)}` });
  const e = await seedEntry(t.db, me.userId);
  await t.db
    .updateTable("renditions")
    .set({ video_codec: "h264", width: 320, height: 240 })
    .where("id", "=", e.renditionId)
    .execute();
  return e.mediaId;
}

/** A media whose hover preview is made and stored already. */
async function withPreview(): Promise<string> {
  const id = await storedVideo();
  const file = join(h.root, previewKey(id));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, "stored clip");
  await t.db
    .updateTable("media")
    .set({ preview_key: previewKey(id) })
    .where("id", "=", id)
    .execute();
  return id;
}

const job = (mediaId: string, attempts = 2, attemptsMade = 1) => ({
  id: `j-${mediaId}`,
  queue: "preview" as const,
  name: "preview",
  key: `preview:${mediaId}`,
  data: { mediaId } satisfies PreviewJob,
  attemptsMade,
  opts: { attempts },
  signal: new AbortController().signal,
});

/** A preview run writes its clip to its last argument. */
const PREVIEW: Scenario = { steps: [{ writeFile: "{{lastArg}}", content: "clip" }] };

async function depsFor(ffmpeg: Scenario, generatePreviews = true) {
  const probe = JSON.parse(await fixture("ffprobe-clip.json")) as unknown;
  const deps = await h.sessionDeps(ffmpeg, probe);
  return { deps: { ...deps, generatePreviews }, ffmpegRun: h.runs.at(-2) as FakeRun };
}

const scrubOf = (id: string) =>
  t.db.selectFrom("scrub_previews").selectAll().where("media_id", "=", id).executeTakeFirst();

const mediaOf = (id: string) =>
  t.db
    .selectFrom("media")
    .select(["preview_key", "preview_failed_at", "scrub_failed_at"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();

const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe("making a video's scrub previews", () => {
  it("makes them with a new hover preview, from the clip it just made, and stores the grids", async () => {
    const id = await storedVideo();
    const { deps, ffmpegRun } = await depsFor(withScrub(PREVIEW, { stills: 27 }));
    await previewProcessor(deps).process(job(id));
    const [stills, sheets] = await scrubArgvs(ffmpegRun);
    // The fixture is 3 s long and 320x240: a still a second, at its own size.
    expect(after(stills ?? [], "-vf")).toBe("fps=1/1,scale=320:240");
    expect(after(stills ?? [], "-i")).toMatch(/preview\.mp4$/);
    expect(after(sheets ?? [], "-vf")).toBe("tile=5x5");
    expect(await scrubOf(id)).toMatchObject({
      every_seconds: 1,
      frames: 27,
      width: 320,
      height: 240,
      sheets: 2,
      bytes: String("grid 0".length + "grid 1".length),
    });
    expect(await readFile(join(h.root, scrubSheetKey(id, 0)), "utf8")).toBe("grid 0");
    expect(await readFile(join(h.root, scrubSheetKey(id, 1)), "utf8")).toBe("grid 1");
    expect(await mediaOf(id)).toMatchObject({ preview_key: previewKey(id), scrub_failed_at: null });
  });

  it("makes only them for a video that has its hover preview, from the stored one", async () => {
    const id = await withPreview();
    const { deps, ffmpegRun } = await depsFor(withScrub({ steps: [], exitCode: 1 }));
    await previewProcessor(deps).process(job(id));
    const runs = await ffmpegRun.argvs();
    expect(runs).toHaveLength(2);
    expect(after(runs[0] ?? [], "-i")).toBe(join(h.root, previewKey(id)));
    expect(await scrubOf(id)).toMatchObject({ frames: 2, sheets: 1 });
  });

  it("runs nothing for a video with both", async () => {
    const id = await withPreview();
    await t.db
      .insertInto("scrub_previews")
      .values({
        media_id: id,
        every_seconds: 1,
        frames: 1,
        width: 2,
        height: 2,
        sheets: 1,
        bytes: 1,
      })
      .execute();
    const { deps, ffmpegRun } = await depsFor(withScrub(PREVIEW));
    await previewProcessor(deps).process(job(id));
    expect(await ffmpegRun.argvs()).toEqual([]);
  });

  it("leaves them to a job of their own when a run that made the hover preview fails at them", async () => {
    // The job's attempts may have gone on the hover preview: the backfill queues the scrub
    // previews alone, with attempts of their own.
    const id = await storedVideo();
    const { deps } = await depsFor(withScrub(PREVIEW, { failStills: true }));
    await expect(previewProcessor(deps).process(job(id))).rejects.toThrow("stills failed");
    const row = await mediaOf(id);
    expect(row.preview_key).toBe(previewKey(id));
    expect(row.preview_failed_at).toBeNull();
    expect(row.scrub_failed_at).toBeNull();
    expect(await scrubOf(id)).toBeUndefined();
  });

  it("marks them failed on the last attempt of a job for them alone", async () => {
    const id = await withPreview();
    const { deps } = await depsFor(withScrub(PREVIEW, { failStills: true }));
    await expect(previewProcessor(deps).process(job(id))).rejects.toThrow("stills failed");
    const row = await mediaOf(id);
    expect(row.preview_key).toBe(previewKey(id));
    expect(row.scrub_failed_at).not.toBeNull();
  });

  it("leaves them to the next attempt while one is left", async () => {
    const id = await withPreview();
    const { deps } = await depsFor(withScrub(PREVIEW, { failStills: true }));
    await expect(previewProcessor(deps).process(job(id, 2, 0))).rejects.toThrow("stills failed");
    expect((await mediaOf(id)).scrub_failed_at).toBeNull();
  });

  it("never tries again once they failed for good", async () => {
    const id = await withPreview();
    await t.db
      .updateTable("media")
      .set({ scrub_failed_at: new Date() })
      .where("id", "=", id)
      .execute();
    const { deps, ffmpegRun } = await depsFor(withScrub(PREVIEW));
    await previewProcessor(deps).process(job(id));
    expect(await ffmpegRun.argvs()).toEqual([]);
  });

  it("makes none while previews are off", async () => {
    const id = await withPreview();
    const { deps, ffmpegRun } = await depsFor(withScrub(PREVIEW), false);
    await previewProcessor(deps).process(job(id));
    expect(await ffmpegRun.argvs()).toEqual([]);
    expect(await scrubOf(id)).toBeUndefined();
  });
});
