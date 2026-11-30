import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { seedEntry } from "../../test/library.ts";
import { createEmptyDatabase } from "../../test/testDb.ts";
import { insertUser } from "../../test/users.ts";
import { createDb } from "../db/kysely.ts";
import type { Database } from "../db/schema.ts";
import { defaultMigrationsDir } from "./dir.ts";
import { runMigrations } from "./runner.ts";

/**
 * 20261128232437_saved_clips.sql, applied over the schema before it with clips already shared on
 * their own: each shared clip becomes a saved clip of its owner's (docs/sharing.md#clips), once
 * however many ways it was shared; a copy only saved as a file stays out.
 */

const MIGRATION = "20261128232437_saved_clips.sql";

let empty: Awaited<ReturnType<typeof createEmptyDatabase>>;
let db: Kysely<Database>;
let dir: string;
let alice = "";
let entryId = "";

const stage = (name: string) => copyFile(join(defaultMigrationsDir(), name), join(dir, name));

/** A clip copy of `entry`'s range `start`–`end`, Alice's, as the release before made them. */
async function copyOf(start: number, end: number): Promise<string> {
  const entry = await db
    .selectFrom("library_entries")
    .select("rendition_id")
    .where("id", "=", entryId)
    .executeTakeFirstOrThrow();
  const row = await db
    .insertInto("exports")
    .values({
      user_id: alice,
      entry_id: entryId,
      rendition_id: entry.rendition_id,
      cuts: JSON.stringify([{ start: 0, end: start }]),
      clip_start: start,
      clip_end: end,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

const shareOf = (exportId: string, mode: "people" | "link") =>
  db
    .insertInto("clip_shares")
    .values({
      owner_id: alice,
      export_id: exportId,
      entry_id: entryId,
      mode,
      code: mode === "link" ? `sc${String(Math.random()).slice(2)}` : null,
    })
    .execute();

beforeAll(async () => {
  empty = await createEmptyDatabase(inject("postgresUrl"));
  db = createDb(empty.url);
  dir = await mkdtemp(join(tmpdir(), "uroboros-migration-"));
  for (const name of await readdir(defaultMigrationsDir())) {
    if (name.endsWith(".sql") && name < MIGRATION) await stage(name);
  }
  await runMigrations(db, dir);
  alice = await insertUser(db, { username: "sc-alice" });
  entryId = (await seedEntry(db, alice)).entryId;
  // Shared by a link and with people: one saved clip.
  const both = await copyOf(10, 20);
  await shareOf(both, "link");
  await shareOf(both, "people");
  // Shared by a link alone.
  await shareOf(await copyOf(30.5, 42.25), "link");
  // Only saved as a file: no share, so not saved.
  await copyOf(50, 60);
  await stage(MIGRATION);
  await runMigrations(db, dir);
});

afterAll(async () => {
  await db.destroy();
  await empty.drop();
  await rm(dir, { recursive: true, force: true });
});

describe(MIGRATION, () => {
  it("saves each clip shared on its own, once, unnamed; a copy never shared stays out", async () => {
    const rows = await db
      .selectFrom("saved_clips")
      .select(["user_id", "entry_id", "clip_start", "clip_end", "name"])
      .orderBy("clip_start")
      .execute();
    expect(rows).toEqual([
      { user_id: alice, entry_id: entryId, clip_start: 10, clip_end: 20, name: null },
      { user_id: alice, entry_id: entryId, clip_start: 30.5, clip_end: 42.25, name: null },
    ]);
  });
});
