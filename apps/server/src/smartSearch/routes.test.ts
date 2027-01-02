import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Info, LibraryPage, SmartSearchStatus } from "@uroboros/contract";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { seedEntry } from "../../test/library.ts";
import { at, smartSearchOn, TINY_MODEL } from "../../test/smartSearch.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { createStore } from "../storage/index.ts";
import type { SmartSearch } from "./service.ts";
import { storeVectors } from "./vectors.ts";

/** What the app says of smart search, and a search over HTTP that looks in the pictures. */

let t: TestDb;
let dir: string;
let smart: SmartSearch;
let admin: SignedIn;
let member: SignedIn;
beforeAll(async () => {
  t = await TestDb.createWithVectors();
  dir = await mkdtemp(join(tmpdir(), "uroboros-smart-routes-"));
  ({ smart } = await smartSearchOn(t.db, createStore({ kind: "filesystem", root: dir })));
  admin = await signedIn(t.db, { username: "ssadmin", role: "admin" });
  member = await signedIn(t.db, { username: "ssmember" });
});
afterAll(async () => {
  await t.close();
  await rm(dir, { recursive: true, force: true });
});

const app = (who: SignedIn, on = true, attached = true) =>
  asUser(
    createApp(
      {
        db: t.db,
        version: "t",
        logger: pino({ level: "silent" }),
        smartSearch: on ? smart : null,
        attached: () => attached,
      },
      { webDist: null },
    ),
    who,
  );

describe("GET /api/admin/smart-search", () => {
  it("tells an admin how it stands, and off when it is off", async () => {
    const res = await app(admin).request("/api/admin/smart-search");
    expect(SmartSearchStatus.parse(await res.json())).toEqual({
      state: "on",
      model: "base",
      extension: { installed: "1.0.0", offered: "1.0.0", tooOld: false, updatable: false },
      videosRead: 0,
      videosWithStills: 0,
    });
    const off = await app(admin, false).request("/api/admin/smart-search");
    expect(SmartSearchStatus.parse(await off.json()).state).toBe("off");
  });

  it("is an admin's alone", async () => {
    expect((await app(member).request("/api/admin/smart-search")).status).toBe(403);
  });
});

describe("GET /api/info", () => {
  const info = async (...args: Parameters<typeof app>) =>
    Info.parse(await (await app(...args).request("/api/info")).json()).smartSearch;

  it("says whether searches look in the pictures, once they do", async () => {
    await vi.waitFor(async () => {
      expect(await info(member)).toBe(true);
    });
    expect(await info(member, false)).toBe(false);
    // Before the database is attached nothing may ask it.
    expect(await info(member, true, false)).toBe(false);
  });
});

describe("GET /api/library", () => {
  it("looks in the pictures with a search, and there alone when asked", async () => {
    const { mediaId } = await seedEntry(t.db, member.userId, { title: "Untitled 7" });
    await t.db
      .insertInto("scrub_previews")
      .values({
        media_id: mediaId,
        every_seconds: 4,
        frames: 31,
        width: 320,
        height: 180,
        sheets: 2,
        bytes: 1,
      })
      .execute();
    await storeVectors(t.db, mediaId, TINY_MODEL.id, [{ still: 30, atS: 120, vector: at(0) }]);
    for (const query of ["?q=surfing", "?q=surfing&in=picture"]) {
      const res = await app(member).request(`/api/library${query}`);
      const { entries } = LibraryPage.parse(await res.json());
      expect(entries.map((e) => e.title)).toEqual(["Untitled 7"]);
      expect(entries[0]?.matches?.[0]).toMatchObject({
        in: "picture",
        start: 120,
        still: { gridUrl: `/api/library/${entries[0]?.id ?? ""}/scrub/1`, at: 5 },
      });
    }
  });
});
