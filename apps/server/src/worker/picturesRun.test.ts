import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FakeRun } from "@uroboros/ytdlp/testing";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { queuedData } from "../../test/jobs.ts";
import { seedEntry } from "../../test/library.ts";
import { smartSearchOn, TINY_MODEL } from "../../test/smartSearch.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import type { PicturesJob } from "../downloads/queues.ts";
import { RequeueError } from "../jobs/errors.ts";
import type { Job } from "../jobs/queues.ts";
import { scrubSheetKey } from "../previews/scrub.ts";
import { modelStored } from "../smartSearch/modelFiles.ts";
import { sweepPictures } from "../smartSearch/sweep.ts";
import { picturesProcessor } from "./picturesRun.ts";

let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let n = 0;
beforeAll(async () => {
  t = await TestDb.createWithVectors();
  h = await workerHarness(t.db);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

/** The worker with a fake ffmpeg that writes each grid's pixels, and smart search with a fake model. */
async function setup(fetched = true) {
  const base = await h.deps({ steps: [] });
  const ffmpeg = await FakeRun.create({
    steps: [{ writeFile: "{{lastArg}}", content: "pixels" }],
  });
  const deps = {
    ...base,
    transcoder: {
      ...base.transcoder,
      ffmpeg: { binary: ffmpeg.options.binary, env: ffmpeg.options.env },
    },
  };
  const { smart, embedder } = await smartSearchOn(t.db, deps.store, { fetched });
  return { deps, smart, embedder, pictures: picturesProcessor(deps, smart) };
}

/** A video with `frames` stills, one every 4 s, its grids in the store unless `stored` is false. */
async function video(
  deps: Awaited<ReturnType<typeof setup>>["deps"],
  frames: number,
  stored = true,
): Promise<string> {
  const me = await signedIn(t.db, { username: `pic${String(++n)}` });
  const { mediaId } = await seedEntry(t.db, me.userId, { title: `Video ${String(n)}` });
  const sheets = Math.ceil(frames / 25);
  await t.db
    .insertInto("scrub_previews")
    .values({
      media_id: mediaId,
      every_seconds: 4,
      frames,
      width: 320,
      height: 180,
      sheets,
      bytes: 1,
    })
    .execute();
  for (let i = 0; stored && i < sheets; i++)
    await deps.store.putBytes(scrubSheetKey(mediaId, i), Buffer.from("grid"), "image/jpeg");
  return mediaId;
}

const job = (mediaId: string | null, over: Partial<Job<PicturesJob>> = {}): Job<PicturesJob> => ({
  id: "1",
  queue: "pictures",
  name: "pictures",
  key: null,
  data: { mediaId },
  attemptsMade: 0,
  opts: { attempts: 3 },
  signal: new AbortController().signal,
  ...over,
});
const readingOf = (mediaId: string) =>
  t.db
    .selectFrom("picture_readings")
    .selectAll()
    .where("media_id", "=", mediaId)
    .executeTakeFirst();

describe("the pictures job", () => {
  it("reads every still of every grid, and none of the last one's empty places", async () => {
    const { deps, smart, embedder, pictures } = await setup();
    await smart.state();
    const id = await video(deps, 28);
    await pictures.process(job(id));
    expect(embedder.pictures.mock.calls.map(([, grid, which]) => [grid, which.length])).toEqual([
      [{ width: 320, height: 180, columns: 5 }, 25],
      [{ width: 320, height: 180, columns: 5 }, 3],
    ]);
    const { rows } = await sql<{ still: number; at_s: number }>`
      SELECT still, at_s FROM picture_vectors WHERE media_id = ${id} ORDER BY still`.execute(t.db);
    expect(rows).toHaveLength(28);
    expect(rows.at(-1)).toEqual({ still: 27, at_s: 108 });
    expect(await readingOf(id)).toMatchObject({ model: "tiny", stills: 28, failed_at: null });
  });

  it("is tried again after a failure, and marked after the last so it isn't queued again", async () => {
    const { deps, smart, pictures } = await setup();
    await smart.state();
    const id = await video(deps, 3, false);
    await expect(pictures.process(job(id))).rejects.toThrow();
    expect(await readingOf(id)).toBeUndefined();
    await expect(pictures.process(job(id, { attemptsMade: 2 }))).rejects.toThrow();
    const reading = await readingOf(id);
    expect(reading?.failed_at).toBeInstanceOf(Date);
    await sweepPictures(deps, smart);
    const queued = await queuedData<PicturesJob>(t.db, "pictures");
    expect(queued.map((q) => q.mediaId)).not.toContain(id);
    // What failed may have been the storage, not the video: it is tried again in a day.
    await sql`UPDATE picture_readings SET failed_at = now() - interval '25 hours' WHERE media_id = ${id}`.execute(
      t.db,
    );
    await sweepPictures(deps, smart);
    const later = await queuedData<PicturesJob>(t.db, "pictures");
    expect(later.map((q) => q.mediaId)).toContain(id);
  });

  it("marks a video it had no room to read, too, so it isn't tried every minute", async () => {
    const { deps, smart } = await setup();
    await smart.state();
    const id = await video(deps, 1);
    // A file where the work folder should be.
    const workDir = join(deps.workDir, "full");
    await writeFile(workDir, "");
    const pictures = picturesProcessor({ ...deps, workDir }, smart);
    await expect(pictures.process(job(id, { attemptsMade: 2 }))).rejects.toThrow();
    expect((await readingOf(id))?.failed_at).toBeInstanceOf(Date);
  });

  it("goes back to its queue when the replica shuts down, spending no attempt", async () => {
    const { deps, smart, embedder, pictures } = await setup();
    await smart.state();
    const id = await video(deps, 60);
    embedder.pictures.mockImplementation(() => {
      pictures.abortAll();
      return Promise.resolve([]);
    });
    await expect(pictures.process(job(id, { attemptsMade: 2 }))).rejects.toBeInstanceOf(
      RequeueError,
    );
    expect(await readingOf(id)).toBeUndefined();
  });

  it("doesn't wait for the model's answer when the replica shuts down", async () => {
    const { deps, smart, embedder, pictures } = await setup();
    await smart.state();
    const id = await video(deps, 3);
    embedder.pictures.mockImplementation(() => {
      pictures.abortAll();
      return new Promise(() => undefined);
    });
    await expect(pictures.process(job(id))).rejects.toBeInstanceOf(RequeueError);
  }, 3000);

  it("does nothing for a video gone since", async () => {
    const { smart, embedder, pictures } = await setup();
    await smart.state();
    await pictures.process(job("0190a3f2-7c1e-7000-8000-0000000000fe"));
    expect(embedder.pictures).not.toHaveBeenCalled();
  });
});

describe("sweepPictures", () => {
  it("queues the model first, once, and the videos only when it is there", async () => {
    await t.db.deleteFrom("jobs").execute();
    const { deps, smart } = await setup(false);
    for (const f of TINY_MODEL.files) await deps.store.delete(`.models/tiny/${f.path}`);
    await video(deps, 1);
    expect(await sweepPictures(deps, smart)).toBe(1);
    expect(await sweepPictures(deps, smart)).toBe(0);
    expect(await queuedData<PicturesJob>(t.db, "pictures")).toEqual([{ mediaId: null }]);
    expect(await modelStored(deps.store, TINY_MODEL)).toBe(false);
  });

  it("keeps a short queue, so a new video waits behind few others, the newest first", async () => {
    await t.db.deleteFrom("jobs").execute();
    const { deps, smart } = await setup();
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await video(deps, 1));
    const waiting = async () =>
      (await queuedData<PicturesJob>(t.db, "pictures")).map((q) => q.mediaId);
    expect(await sweepPictures(deps, smart, 2)).toBe(2);
    expect((await waiting()).toSorted()).toEqual(ids.slice(2).toSorted());
    expect(await sweepPictures(deps, smart, 2)).toBe(0);
    // One is done, and a video comes that is newer than all that wait.
    await t.db
      .deleteFrom("jobs")
      .where("key", "=", `pictures:${ids[3] ?? ""}`)
      .execute();
    const fresh = await video(deps, 1);
    expect(await sweepPictures(deps, smart, 2)).toBe(1);
    expect(await waiting()).toContain(fresh);
  });

  it("queues each video once, and again for another model", async () => {
    await t.db.deleteFrom("jobs").execute();
    const { deps, smart, pictures } = await setup();
    const id = await video(deps, 2);
    await sweepPictures(deps, smart);
    await sweepPictures(deps, smart);
    const mine = async () =>
      (await queuedData<PicturesJob>(t.db, "pictures")).filter((q) => q.mediaId === id);
    expect(await mine()).toHaveLength(1);
    await pictures.process(job(id));
    await t.db.deleteFrom("jobs").execute();
    await sweepPictures(deps, smart);
    expect(await mine()).toHaveLength(0);
    await sweepPictures(deps, { ...smart, model: { ...TINY_MODEL, id: "other" } });
    expect(await mine()).toHaveLength(1);
  });
});
