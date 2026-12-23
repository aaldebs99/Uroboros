import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { queuedData } from "../../test/jobs.ts";
import { seedEntry } from "../../test/library.ts";
import { TestDb } from "../../test/testDb.ts";
import type { PreviewJob } from "../downloads/queues.ts";
import { previewKey, queuePreview } from "./queue.ts";
import { PREVIEW_SWEEP_BATCH, sweepPreviews } from "./sweep.ts";

let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

/** A media with one rendition: a video unless `video` is false. */
async function media(
  over: {
    video?: boolean;
    orphaned?: boolean;
    preview?: boolean;
    failed?: boolean;
    /** Its scrub previews are made, or failed for good. */
    scrubbed?: boolean;
    scrubFailed?: boolean;
  } = {},
): Promise<string> {
  const me = await signedIn(t.db, { username: `ps${String(++n)}` });
  const e = await seedEntry(t.db, me.userId);
  await t.db
    .updateTable("renditions")
    .set({
      video_codec: over.video === false ? null : "h264",
      audio_codec: "aac",
      orphaned_at: over.orphaned === true ? new Date() : null,
    })
    .where("id", "=", e.renditionId)
    .execute();
  await t.db
    .updateTable("media")
    .set({
      preview_key: over.preview === true ? previewKey(e.mediaId) : null,
      preview_failed_at: over.failed === true ? new Date() : null,
      scrub_failed_at: over.scrubFailed === true ? new Date() : null,
    })
    .where("id", "=", e.mediaId)
    .execute();
  if (over.scrubbed === true) {
    await t.db
      .insertInto("scrub_previews")
      .values({
        media_id: e.mediaId,
        every_seconds: 1,
        frames: 1,
        width: 2,
        height: 2,
        sheets: 1,
        bytes: 1,
      })
      .execute();
  }
  return e.mediaId;
}

const queued = async () =>
  new Set((await queuedData<PreviewJob>(t.db, "preview")).map((j) => j.mediaId));

describe("sweepPreviews", () => {
  it("queues the stored videos with no preview, and nothing else", async () => {
    const due = await media();
    const done = await media({ preview: true, scrubbed: true });
    const failed = await media({ failed: true });
    const audio = await media({ video: false });
    const orphaned = await media({ orphaned: true });
    const waiting = await media();
    await queuePreview(h.ctx, waiting);
    expect(await sweepPreviews(h.ctx)).toBe(1);
    const ids = await queued();
    expect(ids.has(due)).toBe(true);
    expect(ids.has(waiting)).toBe(true);
    for (const skipped of [done, failed, audio, orphaned]) expect(ids.has(skipped)).toBe(false);
    // Each is queued once: a second pass finds nothing new.
    expect(await sweepPreviews(h.ctx)).toBe(0);
  });

  it("never queues a video that has its preview and its scrub previews (a second profile of it, say)", async () => {
    const done = await media({ preview: true, scrubbed: true });
    const failed = await media({ preview: true, scrubFailed: true });
    await queuePreview(h.ctx, done);
    await queuePreview(h.ctx, failed);
    const ids = await queued();
    expect(ids.has(done)).toBe(false);
    expect(ids.has(failed)).toBe(false);
  });

  it("queues a video that has its preview but not its scrub previews, for them", async () => {
    const stills = await media({ preview: true });
    await queuePreview(h.ctx, stills);
    expect((await queued()).has(stills)).toBe(true);
  });

  it("queues the videos with a preview and no scrub previews, none failed for good", async () => {
    const due = await media({ preview: true });
    const done = await media({ preview: true, scrubbed: true });
    const failed = await media({ preview: true, scrubFailed: true });
    // Nobody has it any more: the reaper will take its preview, so no scrub previews either.
    const orphaned = await media({ preview: true, orphaned: true });
    await sweepPreviews(h.ctx);
    const ids = await queued();
    expect(ids.has(due)).toBe(true);
    for (const skipped of [done, failed, orphaned]) expect(ids.has(skipped)).toBe(false);
  });

  it("fills a pass with previews before scrub previews", async () => {
    await t.db.deleteFrom("jobs").where("queue", "=", "preview").execute();
    const stills = await media({ preview: true });
    for (let i = 0; i < PREVIEW_SWEEP_BATCH; i++) await media();
    expect(await sweepPreviews(h.ctx)).toBe(PREVIEW_SWEEP_BATCH);
    expect((await queued()).has(stills)).toBe(false);
    // The previews left fill less than a pass now, and the scrub previews take the rest.
    await sweepPreviews(h.ctx);
    expect((await queued()).has(stills)).toBe(true);
  });

  it("queues at most a batch per pass", async () => {
    await t.db.deleteFrom("jobs").where("queue", "=", "preview").execute();
    const before = (await queued()).size;
    for (let i = 0; i < PREVIEW_SWEEP_BATCH + 2; i++) await media();
    const first = await sweepPreviews(h.ctx);
    expect(first).toBe(PREVIEW_SWEEP_BATCH);
    expect((await queued()).size).toBe(before + PREVIEW_SWEEP_BATCH);
    expect(await sweepPreviews(h.ctx)).toBeGreaterThanOrEqual(2);
  });
});
