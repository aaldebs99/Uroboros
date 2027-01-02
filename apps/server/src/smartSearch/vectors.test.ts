import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { seedEntry } from "../../test/library.ts";
import { withAdmin } from "../../test/pgAdmin.ts";
import { TestDb } from "../../test/testDb.ts";
import { signedIn } from "../../test/auth.ts";
import { createDb } from "../db/kysely.ts";
import {
  asVector,
  extensionOf,
  prepareVectors,
  storeVectors,
  tooOld,
  updatable,
} from "./vectors.ts";

const open: TestDb[] = [];
const make = async (how: () => Promise<TestDb>) => {
  const t = await how();
  open.push(t);
  return t;
};
afterEach(async () => {
  await Promise.all(open.splice(0).map((t) => t.close()));
});

const vectors = (...rows: number[][]) =>
  rows.map((row, still) => ({ still, atS: still * 10, vector: Float32Array.from(row) }));

describe("prepareVectors", () => {
  it("turns the extension on where it may, and makes the table once", async () => {
    const { db } = await make(TestDb.createWithVectors);
    expect(await extensionOf(db)).toEqual({ installed: null, offered: "1.0.0" });
    // As replicas starting together do.
    expect(await Promise.all([prepareVectors(db), prepareVectors(db)])).toEqual([true, true]);
    expect(await extensionOf(db)).toEqual({ installed: "1.0.0", offered: "1.0.0" });
    const { rows } = await sql`SELECT * FROM picture_vectors`.execute(db);
    expect(rows).toEqual([]);
  });

  it("leaves a table it made before alone: a backup reading it would hold up the searches", async () => {
    const { db } = await make(TestDb.createWithVectors);
    await prepareVectors(db);
    await db.transaction().execute(async (backup) => {
      await sql`LOCK TABLE picture_vectors IN ACCESS SHARE MODE`.execute(backup);
      expect(await prepareVectors(db)).toBe(true);
    });
  });

  it("does without where the server has no such extension", async () => {
    const { db } = await make(TestDb.create);
    expect(await extensionOf(db)).toEqual({ installed: null, offered: null });
    expect(await prepareVectors(db)).toBe(false);
  });

  it("waits for an admin where its user may not, and goes on once one has", async () => {
    const t = await make(TestDb.createWithVectors);
    const role = `plain_${new URL(t.url).pathname.slice(1)}`;
    await sql`CREATE ROLE ${sql.id(role)} LOGIN PASSWORD 'plain'`.execute(t.db);
    await sql`GRANT ALL ON SCHEMA public TO ${sql.id(role)}`.execute(t.db);
    await sql`GRANT ALL ON ALL TABLES IN SCHEMA public TO ${sql.id(role)}`.execute(t.db);
    const url = new URL(t.url);
    url.username = role;
    url.password = "plain";
    const plain = createDb(url.toString());
    try {
      expect(await prepareVectors(plain)).toBe(false);
      await withAdmin(t.url, (admin) => admin.query("CREATE EXTENSION vector"));
      expect(await prepareVectors(plain)).toBe(true);
      await sql`DROP TABLE picture_vectors`.execute(plain);
    } finally {
      await plain.destroy();
      await sql`DROP OWNED BY ${sql.id(role)}`.execute(t.db);
      await sql`DROP ROLE ${sql.id(role)}`.execute(t.db);
    }
  });
});

describe("tooOld", () => {
  it("is a version without halfvec, which came in 0.7.0", () => {
    const old = (installed: string | null, offered: string | null) =>
      tooOld({ installed, offered });
    expect(old("0.6.2", "0.6.2")).toBe(true);
    expect(old(null, "0.5.1")).toBe(true);
    // What the database uses counts, not what its server could update it to.
    expect(old("0.6.2", "1.0.0")).toBe(true);
    expect([old("0.7.0", "0.7.0"), old("0.10.1", null), old("1.0.0", null)]).toEqual([
      false,
      false,
      false,
    ]);
    expect(old(null, null)).toBe(false);
  });
});

describe("updatable", () => {
  it("is an extension its server has another version of, recent enough to run on", () => {
    expect(updatable({ installed: "0.8.7", offered: "1.0.0" })).toBe(true);
    expect(updatable({ installed: "0.5.1", offered: "0.7.4" })).toBe(true);
    expect(updatable({ installed: "0.5.1", offered: "0.6.2" })).toBe(false);
    expect(updatable({ installed: "1.0.0", offered: "1.0.0" })).toBe(false);
    expect(updatable({ installed: null, offered: "1.0.0" })).toBe(false);
    expect(updatable({ installed: "1.0.0", offered: null })).toBe(false);
  });
});

describe("storeVectors", () => {
  it("replaces a video's vectors and says which model read them", async () => {
    const { db } = await make(TestDb.createWithVectors);
    await prepareVectors(db);
    const { userId } = await signedIn(db, { username: "vstore" });
    const { mediaId } = await seedEntry(db, userId, { title: "Seen" });
    await storeVectors(db, mediaId, "old", vectors([1, 0], [0, 1], [1, 0]));
    await storeVectors(db, mediaId, "new", vectors([0, 1], [1, 0]));
    const { rows } = await sql`
      SELECT model, still, at_s, v::text AS v FROM picture_vectors ORDER BY still`.execute(db);
    expect(rows).toEqual([
      { model: "new", still: 0, at_s: 0, v: "[0,1]" },
      { model: "new", still: 1, at_s: 10, v: "[1,0]" },
    ]);
    const reading = await db.selectFrom("picture_readings").selectAll().executeTakeFirstOrThrow();
    expect(reading).toMatchObject({ media_id: mediaId, model: "new", stills: 2, failed_at: null });
  });

  it("goes with its video", async () => {
    const { db } = await make(TestDb.createWithVectors);
    await prepareVectors(db);
    const { userId } = await signedIn(db, { username: "vgone" });
    const { mediaId, entryId } = await seedEntry(db, userId, { title: "Gone" });
    await storeVectors(db, mediaId, "m", vectors([1, 0]));
    await db.deleteFrom("library_entries").where("id", "=", entryId).execute();
    await db.deleteFrom("renditions").where("media_id", "=", mediaId).execute();
    await db.deleteFrom("media").where("id", "=", mediaId).execute();
    const { rows } = await sql`SELECT * FROM picture_vectors`.execute(db);
    expect(rows).toEqual([]);
  });

  it("has every video read again once its table is made anew, as after a restore without it", async () => {
    const { db } = await make(TestDb.createWithVectors);
    await prepareVectors(db);
    const { userId } = await signedIn(db, { username: "vanew" });
    const { mediaId } = await seedEntry(db, userId, { title: "Read before" });
    await storeVectors(db, mediaId, "m", vectors([1, 0]));
    await prepareVectors(db);
    expect(await db.selectFrom("picture_readings").selectAll().execute()).toHaveLength(1);
    await sql`DROP TABLE picture_vectors`.execute(db);
    await prepareVectors(db);
    expect(await db.selectFrom("picture_readings").selectAll().execute()).toEqual([]);
  });

  it("leaves no vectors for a video gone meanwhile", async () => {
    const { db } = await make(TestDb.createWithVectors);
    await prepareVectors(db);
    await storeVectors(db, "0190a3f2-7c1e-7000-8000-0000000000ff", "m", vectors([1, 0]));
    const { rows } = await sql`SELECT * FROM picture_vectors`.execute(db);
    expect(rows).toEqual([]);
  });
});

describe("asVector", () => {
  it("writes numbers the extension reads, however small", () => {
    expect(asVector(Float32Array.from([0.5, -0.25, 1e-9]))).toBe("[0.500000,-0.250000,0.000000]");
  });
});
