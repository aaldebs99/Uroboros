import type { OpenAPIHono } from "@hono/zod-openapi";
import { SITE_COOKIES_MAX_CHARS, SiteCookies, SiteCookiesView } from "@uroboros/contract";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { mcpToken } from "../../test/mcp.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { savedSites, takeCookies } from "./forJobs.ts";

const logger = pino({ level: "silent" });
const KEY = Buffer.alloc(32, 9);
const OTHER_KEY = Buffer.alloc(32, 8);
const HEADER = "# Netscape HTTP Cookie File\n";

let testDb: TestDb;
let app: OpenAPIHono;
let keyless: OpenAPIHono;

const appWith = (secretsKey: Buffer | null) =>
  createApp(
    { db: testDb.db, version: "t", logger, auth: { secureCookies: false }, secretsKey },
    { webDist: null },
  );

beforeAll(async () => {
  testDb = await TestDb.create();
  app = appWith(KEY);
  keyless = appWith(null);
});
afterAll(async () => {
  await testDb.close();
});

const cookie = (domain: string, name: string, value: string) =>
  `${domain}\tTRUE\t/\tTRUE\t0\t${name}\t${value}\n`;

const put = (on: OpenAPIHono, u: SignedIn, site: string, cookies: string) =>
  asUser(on, u).request(`/api/me/site-cookies/${site}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cookies }),
  });

const list = async (on: OpenAPIHono, u: SignedIn) => {
  const res = await asUser(on, u).request("/api/me/site-cookies");
  expect(res.status).toBe(200);
  return SiteCookies.parse(await res.json());
};

describe("site cookies", () => {
  it("saves, replaces and lists a site's cookies without ever returning or storing them", async () => {
    const u = await signedIn(testDb.db, { username: "sc1" });
    const first = await put(app, u, "youtube.com", HEADER + cookie(".youtube.com", "SID", "old"));
    expect(first.status).toBe(200);
    expect(SiteCookiesView.parse(await first.json())).toMatchObject({
      site: "youtube.com",
      state: "ok",
      lastUsedAt: null,
    });
    const text = HEADER + cookie(".youtube.com", "SID", "secret-value");
    await put(app, u, "youtube.com", text);
    const body = await list(app, u);
    expect(body.enabled).toBe(true);
    expect(body.sites).toEqual([expect.objectContaining({ site: "youtube.com", state: "ok" })]);
    expect(JSON.stringify(body)).not.toContain("secret-value");
    const row = await testDb.db
      .selectFrom("site_cookies")
      .select("cookies_sealed")
      .where("user_id", "=", u.userId)
      .executeTakeFirstOrThrow();
    expect(row.cookies_sealed.includes(Buffer.from("secret-value"))).toBe(false);
    expect(await takeCookies(testDb.db, KEY, u.userId, "https://www.youtube.com/watch?v=x")).toBe(
      text,
    );
  });

  it("keeps only the site's own cookies out of what it is sent", async () => {
    const u = await signedIn(testDb.db, { username: "sc2" });
    const own = cookie(".youtube.com", "SID", "mine");
    const sent = `${HEADER}${cookie("bank.example", "session", "money")}not a cookie\n${own}`;
    expect((await put(app, u, "youtube.com", sent)).status).toBe(200);
    expect(await takeCookies(testDb.db, KEY, u.userId, "https://youtu.be/x")).toBe(HEADER + own);
  });

  it("refuses what has no cookies for the site, a site by another name, and too much", async () => {
    const u = await signedIn(testDb.db, { username: "sc3" });
    const own = HEADER + cookie(".youtube.com", "SID", "mine");
    expect((await put(app, u, "vimeo.com", own)).status).toBe(400);
    expect((await put(app, u, "youtube.com", "hello")).status).toBe(400);
    // A second name for a site would be a second row of it, which nothing would find.
    expect((await put(app, u, "www.youtube.com", own)).status).toBe(400);
    expect((await put(app, u, "youtu.be", own)).status).toBe(400);
    const large = own + "#".repeat(SITE_COOKIES_MAX_CHARS);
    expect((await put(app, u, "youtube.com", large)).status).toBe(400);
    expect((await list(app, u)).sites).toEqual([]);
  });

  it("removes a site's cookies, and answers 404 for one that is not there", async () => {
    const u = await signedIn(testDb.db, { username: "sc4" });
    await put(app, u, "vimeo.com", HEADER + cookie(".vimeo.com", "a", "1"));
    const del = () =>
      asUser(app, u).request("/api/me/site-cookies/vimeo.com", { method: "DELETE" });
    expect((await del()).status).toBe(204);
    expect((await del()).status).toBe(404);
    expect((await list(app, u)).sites).toEqual([]);
    expect(await takeCookies(testDb.db, KEY, u.userId, "https://vimeo.com/1")).toBeNull();
  });

  it("keeps each person's cookies to themselves", async () => {
    const a = await signedIn(testDb.db, { username: "sc5a" });
    const b = await signedIn(testDb.db, { username: "sc5b" });
    await put(app, a, "vimeo.com", HEADER + cookie(".vimeo.com", "a", "1"));
    expect((await list(app, b)).sites).toEqual([]);
    const del = await asUser(app, b).request("/api/me/site-cookies/vimeo.com", {
      method: "DELETE",
    });
    expect(del.status).toBe(404);
    expect(await takeCookies(testDb.db, KEY, b.userId, "https://vimeo.com/1")).toBeNull();
    // Sealed for their owner: a row moved to another person doesn't open.
    await testDb.db
      .updateTable("site_cookies")
      .set({ user_id: b.userId })
      .where("user_id", "=", a.userId)
      .execute();
    expect((await list(app, b)).sites).toEqual([
      expect.objectContaining({ site: "vimeo.com", state: "unreadable" }),
    ]);
    expect(await takeCookies(testDb.db, KEY, b.userId, "https://vimeo.com/1")).toBeNull();
  });

  it("is off without a key, or with another: nothing saves, opens or is offered", async () => {
    const u = await signedIn(testDb.db, { username: "sc6" });
    const text = HEADER + cookie(".vimeo.com", "a", "1");
    await put(app, u, "vimeo.com", text);
    expect(await savedSites(testDb.db, KEY, u.userId)).toEqual(new Set(["vimeo.com"]));
    expect((await put(keyless, u, "vimeo.com", text)).status).toBe(409);
    const off = await list(keyless, u);
    expect(off.enabled).toBe(false);
    expect(off.sites).toEqual([expect.objectContaining({ state: "unreadable" })]);
    expect((await list(appWith(OTHER_KEY), u)).sites).toEqual([
      expect.objectContaining({ state: "unreadable" }),
    ]);
    for (const key of [null, OTHER_KEY]) {
      expect(await savedSites(testDb.db, key, u.userId)).toEqual(new Set());
      expect(await takeCookies(testDb.db, key, u.userId, "https://vimeo.com/1")).toBeNull();
    }
  });

  it("gives a link its own site's cookies alone, and notes when", async () => {
    const u = await signedIn(testDb.db, { username: "sc7" });
    await put(app, u, "vimeo.com", HEADER + cookie(".vimeo.com", "a", "1"));
    for (const url of [
      "https://youtube.com/watch?v=x",
      "https://vimeo.com.evil.example/1",
      "https://vimeo.com@evil.example/1",
      "not a link",
    ]) {
      expect(await takeCookies(testDb.db, KEY, u.userId, url)).toBeNull();
    }
    expect((await list(app, u)).sites[0]?.lastUsedAt).toBeNull();
    expect(
      await takeCookies(testDb.db, KEY, u.userId, "https://player.vimeo.com/1"),
    ).not.toBeNull();
    expect((await list(app, u)).sites[0]?.lastUsedAt).not.toBeNull();
  });

  it("refuses the person's own API token, reading or saving", async () => {
    const u = await signedIn(testDb.db, { username: "sc8" });
    const headers = {
      authorization: `Bearer ${await mcpToken(testDb.db, u.userId, { scopes: ["api"] })}`,
    };
    expect((await app.request("/api/me", { headers })).status).toBe(200);
    expect((await app.request("/api/me/site-cookies", { headers })).status).toBe(403);
    const saved = await app.request("/api/me/site-cookies/vimeo.com", {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ cookies: HEADER + cookie(".vimeo.com", "a", "1") }),
    });
    expect(saved.status).toBe(403);
    expect((await list(app, u)).sites).toEqual([]);
  });
});
