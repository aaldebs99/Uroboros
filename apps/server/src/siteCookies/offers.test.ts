import type { OpenAPIHono } from "@hono/zod-openapi";
import { CookiesOffer, DownloadRequest } from "@uroboros/contract";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { COOKIES_KEY, downloadOf, haveCookies } from "../../test/cookies.ts";
import { downloadHarness, post, seededDefault } from "../../test/downloads.ts";
import { fetchJob, queuedFetch } from "../../test/fetchJobs.ts";
import { seedEntry } from "../../test/library.ts";
import { mcpToken } from "../../test/mcp.ts";
import { TestDb } from "../../test/testDb.ts";
import { workerHarness } from "../../test/workerDeps.ts";
import { createApp } from "../api/app.ts";
import { cancelDownload, retryDownload } from "../downloads/dispatch.ts";
import { downloadRows, toDownloads } from "../downloads/serialize.ts";
import { createCancelRegistry, fetchProcessor } from "../worker/fetch.ts";

const SITE = "127.0.0.1";
const logger = pino({ level: "silent" });

let testDb: TestDb;
let h: Awaited<ReturnType<typeof workerHarness>>;
let app: OpenAPIHono;
let n = 0;

beforeAll(async () => {
  testDb = await TestDb.create();
  h = await workerHarness(testDb.db, 3);
  const { ctx } = await downloadHarness(testDb.db);
  app = createApp(
    {
      db: testDb.db,
      version: "t",
      logger,
      auth: { secureCookies: false },
      secretsKey: COOKIES_KEY,
      downloads: ctx,
    },
    { webDist: null },
  );
});
afterAll(async () => {
  await h.close();
  await testDb.close();
});

const person = async (cookies = true, role: "admin" | "member" = "member") => {
  const u = await signedIn(testDb.db, { username: `of${String(++n)}`, role });
  if (cookies) await haveCookies(testDb.db, u.userId, SITE);
  return u;
};
/** A download of `video` that fails for each of `users` with this line of yt-dlp's. */
async function fails(
  video: string,
  users: SignedIn[],
  stderr = "ERROR: x: Private video\n",
  queued: () => Promise<unknown> = () => Promise.resolve(),
) {
  const data = await queuedFetch(testDb.db, video, users);
  await queued();
  const base = await h.deps({ steps: [{ stderr }], exitCode: 1 });
  const deps = { ...base, ytdlp: { ...base.ytdlp, secretsKey: COOKIES_KEY } };
  await fetchProcessor(deps, createCancelRegistry())(fetchJob(data, 2)).catch(() => undefined);
  const [first] = users;
  if (first === undefined) throw new Error("nobody");
  return (await downloadOf(testDb.db, first.userId, video)).id;
}
const offers = async (u: SignedIn) => {
  const res = await asUser(app, u).request("/api/me/site-cookies/offers");
  expect(res.status).toBe(200);
  return z.array(CookiesOffer).parse(await res.json());
};
const use = (u: SignedIn, id: string, kind = "download") =>
  post(asUser(app, u), "/api/me/site-cookies/use", { kind, id });

describe("offering cookies", () => {
  it("asks about a failed download once its owner has cookies for the site, and only then", async () => {
    const [has, hasNot] = [await person(), await person(false)];
    const id = await fails("of-1", [has, hasNot]);
    expect(await offers(has)).toEqual([
      { kind: "download", id, title: "of-1", site: SITE, errorKind: "private", waiting: false },
    ]);
    expect(await offers(hasNot)).toEqual([]);
    // Cookies saved later bring no toasts about what failed before.
    await haveCookies(testDb.db, hasNot.userId, SITE);
    expect(await offers(hasNot)).toEqual([]);
  });

  it("doesn't ask where an account can't help", async () => {
    const u = await person();
    await fails("of-2", [u], "ERROR: Unsupported URL: http://x\n");
    await fails("of-3", [u], "ERROR: x: not available in your country\n");
    expect(await offers(u)).toEqual([]);
  });

  it("goes for good when dismissed, tried again, or answered", async () => {
    const u = await person();
    const [a, b, c, d] = [
      await fails("of-4a", [u]),
      await fails("of-4b", [u]),
      await fails("of-4c", [u]),
      await fails("of-4d", [u]),
    ];
    expect((await offers(u)).map((o) => o.id)).toEqual([a, b, c, d]);
    const dismissed = await post(asUser(app, u), "/api/me/site-cookies/offers/dismiss", {
      ids: [a, d],
    });
    expect(dismissed.status).toBe(204);
    await retryDownload(h.ctx, { userId: u.userId, role: "member", via: "session" }, b);
    expect((await use(u, c)).status).toBe(204);
    expect(await offers(u)).toEqual([]);
    // Dismissed is put off, not answered: the Downloads page still can.
    expect((await use(u, a)).status).toBe(204);
  });

  it("goes with the cookies, and with the Toast tick off", async () => {
    const u = await person();
    const id = await fails("of-5", [u]);
    const patch = (on: boolean) =>
      asUser(app, u).request("/api/me/notifications", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ toast: { cookies: on } }),
      });
    expect((await patch(false)).status).toBe(200);
    expect(await offers(u)).toEqual([]);
    await patch(true);
    expect((await offers(u)).map((o) => o.id)).toEqual([id]);
    await asUser(app, u).request(`/api/me/site-cookies/${SITE}`, { method: "DELETE" });
    expect(await offers(u)).toEqual([]);
    const refused = await use(u, id);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      message: `you have no saved cookies for ${SITE}`,
    });
  });

  it("still asks about a new failure after many that waited and then went through", async () => {
    const u = await person();
    const profile = await seededDefault(testDb.db);
    await testDb.db
      .insertInto("downloads")
      .values(
        Array.from({ length: 120 }, (_, i) => ({
          user_id: u.userId,
          url: `http://${SITE}:18765/old-${String(i)}.mp4`,
          extractor: "generic",
          video_id: `old-${String(i)}`,
          profile_id: profile.id,
          profile_revision: profile.revision,
          fetch_key: `old-${String(i)}`,
          args: JSON.stringify({}),
          state: "done" as const,
          cookies_offered_at: new Date(Date.now() - 3_600_000),
        })),
      )
      .execute();
    const id = await fails("of-many", [u]);
    expect((await offers(u)).map((o) => o.id)).toEqual([id]);
  });

  it("still asks about a new failure though many wait for cookies since removed", async () => {
    const u = await person();
    const profile = await seededDefault(testDb.db);
    await testDb.db
      .insertInto("downloads")
      .values(
        Array.from({ length: 120 }, (_, i) => ({
          user_id: u.userId,
          url: `https://gone.example/${String(i)}.mp4`,
          extractor: "generic",
          video_id: `gone-${String(i)}`,
          profile_id: profile.id,
          profile_revision: profile.revision,
          fetch_key: `gone-${String(i)}`,
          args: JSON.stringify({}),
          state: "failed" as const,
          error_kind: "private",
          cookies_offered_at: new Date(Date.now() - 3_600_000),
        })),
      )
      .execute();
    const id = await fails("of-gone", [u]);
    expect((await offers(u)).map((o) => o.id)).toEqual([id]);
  });

  it("leaves other people's alone", async () => {
    const [u, other] = [await person(), await person()];
    const id = await fails("of-6", [u]);
    await post(asUser(app, other), "/api/me/site-cookies/offers/dismiss", { ids: [id] });
    expect((await offers(u)).map((o) => o.id)).toEqual([id]);
    expect(await offers(other)).toEqual([]);
  });
});

describe("saying yes", () => {
  it("is the owner's alone, signed in: not an admin's, another person's or a token's", async () => {
    const [u, other, admin] = [await person(), await person(), await person(true, "admin")];
    const id = await fails("of-7", [u]);
    expect((await use(other, id)).status).toBe(404);
    expect((await use(admin, id)).status).toBe(404);
    const secret = await mcpToken(testDb.db, u.userId, { scopes: ["api"] });
    const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
    const byToken = await app.request("/api/me/site-cookies/use", {
      method: "POST",
      headers,
      body: JSON.stringify({ kind: "download", id }),
    });
    expect(byToken.status).toBe(403);
    // Its Retry is allowed, and is only ever a plain one.
    expect(
      (await app.request(`/api/downloads/${id}/retry`, { method: "POST", headers })).status,
    ).toBe(204);
    const row = await downloadOf(testDb.db, u.userId, "of-7");
    expect(row).toMatchObject({ state: "queued", cookies_ok_at: null });
  });

  it("is refused for one that runs, waits its turn, is cancelled, or cookies can't help", async () => {
    const u = await person();
    await queuedFetch(testDb.db, "of-8", [u]);
    const { id } = await downloadOf(testDb.db, u.userId, "of-8");
    expect((await use(u, id)).status).toBe(409);
    // Running again after a rate limit, which its row still names.
    await testDb.db
      .updateTable("downloads")
      .set({ state: "running", error_kind: "rate_limited", retry_at: new Date() })
      .where("id", "=", id)
      .execute();
    expect((await use(u, id)).status).toBe(409);
    await cancelDownload(h.ctx, { userId: u.userId, role: "member", via: "session" }, id);
    expect((await use(u, id)).status).toBe(409);
    const blocked = await fails("of-9", [u], "ERROR: x: not available in your country\n");
    expect((await use(u, blocked)).status).toBe(409);
  });

  it("is refused for an automatic better copy, which goes to everyone", async () => {
    const u = await person();
    const profile = await seededDefault(testDb.db);
    const media = await testDb.db
      .insertInto("media")
      .values({ extractor: "generic", video_id: "of-10-old", title: "t" })
      .returning("id")
      .executeTakeFirstOrThrow();
    const old = await testDb.db
      .insertInto("renditions")
      .values({
        media_id: media.id,
        profile_id: profile.id,
        profile_revision: "x",
        storage_key: "of-10",
        size_bytes: 1,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const id = await fails("of-10", [u], undefined, () =>
      testDb.db
        .updateTable("downloads")
        .set({ upgrade_of_rendition_id: old.id })
        .where("video_id", "=", "of-10")
        .execute(),
    );
    expect(await offers(u)).toEqual([]);
    expect((await use(u, id)).status).toBe(409);
  });
});

describe("a Refetch that failed", () => {
  it("is never offered cookies, nor takes a yes", async () => {
    const u = await person();
    const old = await fails("of-11", [u]);
    const { entryId } = await seedEntry(testDb.db, u.userId);
    const id = await fails("of-12", [u], undefined, () =>
      testDb.db
        .updateTable("downloads")
        .set({ version_for_entry_id: entryId })
        .where("video_id", "=", "of-12")
        .execute(),
    );
    expect((await offers(u)).map((o) => o.id)).toEqual([old]);
    expect((await use(u, id)).status).toBe(409);
    // Without a site, its row on the Downloads page has no button either.
    const rows = await downloadRows(testDb.db, { userId: u.userId, ids: [id, old] });
    const shown = new Map((await toDownloads(h.ctx, rows)).map((d) => [d.id, d.site]));
    expect([shown.get(id), shown.get(old)]).toEqual([null, SITE]);
  });
});

describe("a failed link past its day", () => {
  /** A link of `u`'s that failed 25 hours ago, its toast open. */
  async function old(u: SignedIn, kind = "private"): Promise<string> {
    const p = await seededDefault(testDb.db);
    const row = await testDb.db
      .insertInto("download_requests")
      .values({
        user_id: u.userId,
        url: `http://${SITE}:18765/old.mp4`,
        profile_id: p.id,
        intent: "download",
        state: "failed",
        error_kind: kind,
        created_at: new Date(Date.now() - 25 * 3_600_000),
        cookies_offered_at: new Date(),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return row.id;
  }
  const links = async (u: SignedIn) => {
    const res = await asUser(app, u).request("/api/downloads/links");
    return z.array(DownloadRequest).parse(await res.json());
  };

  it("is still listed while its toast asks, and only while it does", async () => {
    const [u, off, kind] = [await person(), await person(), await person()];
    const id = await old(u);
    expect((await links(u)).map((l) => l.id)).toEqual([id]);
    await asUser(app, u).request(`/api/me/site-cookies/${SITE}`, { method: "DELETE" });
    expect(await links(u)).toEqual([]);
    await old(off);
    await asUser(app, off).request("/api/me/notifications", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ toast: { cookies: false } }),
    });
    expect(await links(off)).toEqual([]);
    // It asked as the link waited, which then failed in a way they can't help.
    await old(kind, "geo_blocked");
    expect(await links(kind)).toEqual([]);
  });
});

describe("a playlist's videos with cookies", () => {
  async function listed(u: SignedIn, withCookies: boolean) {
    const p = await seededDefault(testDb.db);
    const entry = (id: string, url = `http://${SITE}:18765/${id}.mp4`) => ({
      id,
      extractor: "generic",
      url,
      title: id,
      duration: null,
      uploader: null,
      thumbnailUrl: null,
    });
    const v = String(++n);
    const row = await testDb.db
      .insertInto("download_requests")
      .values({
        user_id: u.userId,
        url: `http://${SITE}:18765/list`,
        profile_id: p.id,
        state: "choosing",
        kind: "playlist",
        entries: JSON.stringify([
          {
            name: "L",
            url: null,
            ticked: true,
            truncated: false,
            entries: [entry(`pl-${v}-a`), entry(`pl-${v}-b`, "https://elsewhere.example/b.mp4")],
          },
        ]),
        cookies_ok_at: withCookies ? new Date() : null,
        expires_at: new Date(Date.now() + 3_600_000),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const queue = (body: object, headers?: Record<string, string>) => {
      const path = `/api/downloads/requests/${row.id}/queue`;
      const json = { entryIds: [`pl-${v}-a`, `pl-${v}-b`], ...body };
      return headers === undefined
        ? post(asUser(app, u), path, json)
        : app.request(path, { method: "POST", headers, body: JSON.stringify(json) });
    };
    const consented = async () =>
      (
        await testDb.db
          .selectFrom("downloads")
          .select(["video_id", "cookies_ok_at"])
          .where("request_id", "=", row.id)
          .orderBy("video_id")
          .execute()
      ).map((d) => d.cookies_ok_at !== null);
    return { queue, consented };
  }

  it("are downloaded without them unless the person ticks it", async () => {
    const { queue, consented } = await listed(await person(), true);
    expect((await queue({})).status).toBe(200);
    expect(await consented()).toEqual([false, false]);
  });

  it("have them when ticked, each for a site there are some for", async () => {
    const { queue, consented } = await listed(await person(), true);
    expect((await queue({ useCookies: true })).status).toBe(200);
    expect(await consented()).toEqual([true, false]);
  });

  it("can't from a list opened without them, or by a token", async () => {
    const u = await person();
    const plain = await listed(u, false);
    expect((await plain.queue({ useCookies: true })).status).toBe(409);
    expect(await plain.consented()).toEqual([]);
    const opened = await listed(u, true);
    const headers = {
      authorization: `Bearer ${await mcpToken(testDb.db, u.userId, { scopes: ["api"] })}`,
      "content-type": "application/json",
    };
    expect((await opened.queue({ useCookies: true }, headers)).status).toBe(403);
    expect(await opened.consented()).toEqual([]);
  });
});
