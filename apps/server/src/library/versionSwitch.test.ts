import { LibraryItem } from "@uroboros/contract";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, type SignedIn } from "../../test/auth.ts";
import { liveJobs } from "../../test/jobs.ts";
import { TestDb } from "../../test/testDb.ts";
import { versionsKit } from "../../test/versions.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { createApp } from "../api/app.ts";
import type { RefetchJob } from "../downloads/queues.ts";
import { createExport, listExports } from "../exports/store.ts";
import { markOrphans, sweepRenditions } from "../storage/reaper.ts";
import { refetchEntryProcessor } from "../worker/refetchEntry.ts";
import { addVersion, deleteVersion, replaceRendition, setVersion } from "./versions.ts";

/** Versions (docs/library.md "Versions"): switching, deleting, what keeps a copy, and the routes. */

const logger = pino({ level: "silent" });
let t: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;

beforeAll(async () => {
  t = await TestDb.create();
  h = await workerHarness(t.db, 5);
});
afterAll(async () => {
  await h.close();
  await t.close();
});

const { user, fetchQueued, downloaded, item, siteHas, refetch, entryOn, versionsRow } = versionsKit(
  () => ({ t, h }),
);

describe("switching and deleting versions", () => {
  async function twoVersions() {
    const u = await user();
    const e = await downloaded(u);
    await refetch(u, e.id);
    const current = (await item(u, e.id)).versions.find((v) => v.current)?.id ?? "";
    return { u, e, first: e.rendition_id, current };
  }

  it("plays another version, keeping the one it played", async () => {
    const { u, e, first, current } = await twoVersions();
    await setVersion(t.db, u.userId, e.id, first);
    const it = await item(u, e.id);
    expect(it.versions.find((v) => v.current)?.id).toBe(first);
    expect((await versionsRow(e.id)).map((r) => r.rendition_id)).toEqual([current]);
  });

  it("removes a version, the newest left playing when it was the current one", async () => {
    const { u, e, first, current } = await twoVersions();
    await deleteVersion(t.db, u.userId, e.id, current);
    expect((await item(u, e.id)).versions.map((v) => [v.id, v.current])).toEqual([[first, true]]);
    await expect(deleteVersion(t.db, u.userId, e.id, first)).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("keeps a kept version's file from the reaper, and lets it go once removed", async () => {
    const { u, e, first, current } = await twoVersions();
    await markOrphans(t.db);
    await sweepRenditions(t.db, -1000);
    const exists = async (id: string) =>
      (await t.db.selectFrom("renditions").select("id").where("id", "=", id).executeTakeFirst()) !==
      undefined;
    expect(await exists(first)).toBe(true);
    await deleteVersion(t.db, u.userId, e.id, first);
    await markOrphans(t.db);
    await sweepRenditions(t.db, -1000);
    expect(await exists(first)).toBe(false);
    expect(await exists(current)).toBe(true);
  });

  it("calls a clip made from the version it played before not current", async () => {
    const { u, e, first } = await twoVersions();
    await t.db
      .insertInto("exports")
      .values({
        user_id: u.userId,
        entry_id: e.id,
        rendition_id: first,
        cuts: "[]",
        created_at: new Date(),
        clip_start: 1,
        clip_end: 2,
      })
      .execute();
    const [copy] = await listExports(t.db, u.userId);
    expect(copy).toMatchObject({ entryId: e.id, current: false });
    await setVersion(t.db, u.userId, e.id, first);
    expect((await listExports(t.db, u.userId))[0]).toMatchObject({ current: true });
  });

  it("leaves a copy another entry of theirs plays to that entry", async () => {
    const { u, e, first, current } = await twoVersions();
    await entryOn(u, e.media_id, first);
    // A refetch settling here, say, after the video was downloaded again meanwhile.
    expect(await t.db.transaction().execute((tx) => addVersion(tx, e.id, first))).toBe(false);
    expect((await item(u, e.id)).versions.find((v) => v.current)?.id).toBe(current);
    await expect(setVersion(t.db, u.userId, e.id, first)).rejects.toMatchObject({
      code: "conflict",
    });
    // Its other version is that entry's: none other can play, which is not its only version.
    await expect(deleteVersion(t.db, u.userId, e.id, current)).rejects.toMatchObject({
      code: "conflict",
      message: "your library's other entries play all its other versions",
    });
  });

  it("falls back, as it deletes the one playing, on a version no other entry of theirs plays", async () => {
    const { u, e, first } = await twoVersions();
    await refetch(u, e.id);
    const [newest, middle] = (await item(u, e.id)).versions;
    if (newest === undefined || middle === undefined) throw new Error("three versions expected");
    await entryOn(u, e.media_id, middle.id);
    await deleteVersion(t.db, u.userId, e.id, newest.id);
    expect((await item(u, e.id)).versions.find((v) => v.current)?.id).toBe(first);
  });

  it("moves no one onto a better copy they have already", async () => {
    const { u, e, first, current } = await twoVersions();
    const other = await user();
    const second = await entryOn(u, e.media_id, first);
    await entryOn(other, e.media_id, first);
    expect(await t.db.transaction().execute((tx) => replaceRendition(tx, first, current))).toBe(1);
    const plays = (entryId: string) =>
      t.db
        .selectFrom("library_entries")
        .select("rendition_id")
        .where("id", "=", entryId)
        .executeTakeFirstOrThrow();
    expect((await plays(second)).rendition_id).toBe(first);
  });

  it("makes a clip again after a switch, and hands the first back once switched back", async () => {
    const { u, e, first, current } = await twoVersions();
    const clip = { start: 1, end: 2 };
    const a = await createExport(h.ctx, u.userId, e.id, clip);
    await setVersion(t.db, u.userId, e.id, first);
    const b = await createExport(h.ctx, u.userId, e.id, clip);
    expect(b.created).toBe(true);
    expect(b.export.id).not.toBe(a.export.id);
    await setVersion(t.db, u.userId, e.id, current);
    expect(await createExport(h.ctx, u.userId, e.id, clip)).toMatchObject({
      created: false,
      export: { id: a.export.id },
    });
  });

  it("keeps the copy a person switched back to when a better one replaces it", async () => {
    const { u, e, first, current } = await twoVersions();
    await setVersion(t.db, u.userId, e.id, first);
    const better = await t.db
      .insertInto("renditions")
      .values({
        media_id: e.media_id,
        profile_id: e.data.profileId,
        profile_revision: `${e.data.revision}~v-zz`,
        storage_key: `media/${e.media_id}/better.mp4`,
        size_bytes: 10,
        container: "mp4",
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await t.db.transaction().execute((tx) => replaceRendition(tx, first, better.id));
    const kept = (await versionsRow(e.id)).map((r) => r.rendition_id);
    expect(kept.sort()).toEqual([first, current].sort());
  });

  it("refuses someone else's entry and a copy that isn't one of its versions", async () => {
    const { u, e, first } = await twoVersions();
    const other = await user();
    await expect(setVersion(t.db, other.userId, e.id, first)).rejects.toMatchObject({
      code: "not_found",
    });
    const stranger = await downloaded(other);
    await expect(setVersion(t.db, u.userId, e.id, stranger.rendition_id)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("the version routes", () => {
  const app = (s: SignedIn) =>
    asUser(
      createApp({ db: t.db, version: "0.1.5", logger, downloads: h.ctx }, { webDist: null }),
      s,
    );

  it("refetches, switches and deletes over HTTP; a shared viewer sees no versions", async () => {
    const u = await user();
    const e = await downloaded(u);
    const res = await app(u).request(`/api/library/${e.id}/refetch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ force: true }),
    });
    expect(res.status).toBe(202);
    const [job] = (await liveJobs(t.db, "probe")).filter((j) => j.name === "refetch");
    expect(job?.data).toEqual({ entryId: e.id, userId: u.userId, force: true });
    await refetchEntryProcessor(await h.deps(siteHas(1)))({ data: job?.data as RefetchJob });
    await t.db.deleteFrom("jobs").where("queue", "=", "probe").execute();
    await fetchQueued();
    const it = LibraryItem.parse(await (await app(u).request(`/api/library/${e.id}`)).json());
    expect(it.versions).toHaveLength(2);
    const put = await app(u).request(`/api/library/${e.id}/version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ versionId: e.rendition_id }),
    });
    expect(put.status).toBe(204);
    const current = it.versions.find((v) => v.current)?.id ?? "";
    const del = await app(u).request(`/api/library/${e.id}/versions/${current}`, {
      method: "DELETE",
    });
    expect(del.status).toBe(204);
    // Shared with a friend, the entry shows them neither its versions nor Refetch.
    const friend = await user();
    const share = await t.db
      .insertInto("shares")
      .values({ owner_id: u.userId, entry_id: e.id, mode: "people" })
      .returning("id")
      .executeTakeFirstOrThrow();
    await t.db
      .insertInto("share_people")
      .values({ share_id: share.id, user_id: friend.userId })
      .execute();
    await refetch(u, e.id);
    expect((await item(u, e.id)).versions).toHaveLength(2);
    const seen = LibraryItem.parse(
      await (await app(friend).request(`/api/library/${e.id}`)).json(),
    );
    expect(seen).toMatchObject({ versions: [], refetchable: false });
  });
});
