import { mkdtemp, copyFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createEmptyDatabase } from "../../test/testDb.ts";
import { insertUser } from "../../test/users.ts";
import { createDb } from "../db/kysely.ts";
import type { Database } from "../db/schema.ts";
import { defaultMigrationsDir } from "./dir.ts";
import { runMigrations } from "./runner.ts";

/**
 * 20261201060508_drop_twitch_logins.sql, applied over the schema before it with logins saved:
 * every saved Twitch login goes (Twitch's password sign-in is gone, docs/downloads.md#site-logins),
 * and every other site's stays, whoever saved it.
 */

const MIGRATION = "20261201060508_drop_twitch_logins.sql";

let empty: Awaited<ReturnType<typeof createEmptyDatabase>>;
let db: Kysely<Database>;
let dir: string;
let alice = "";
let bob = "";

const stage = (name: string) => copyFile(join(defaultMigrationsDir(), name), join(dir, name));

const saved = (userId: string, site: string) =>
  db
    .insertInto("site_logins")
    .values({ user_id: userId, site, username: "me", password_sealed: Buffer.from("sealed") })
    .execute();

beforeAll(async () => {
  empty = await createEmptyDatabase(inject("postgresUrl"));
  db = createDb(empty.url);
  dir = await mkdtemp(join(tmpdir(), "uroboros-migration-"));
  for (const name of await readdir(defaultMigrationsDir())) {
    if (name.endsWith(".sql") && name < MIGRATION) await stage(name);
  }
  await runMigrations(db, dir);
  alice = await insertUser(db, { username: "dt-alice" });
  bob = await insertUser(db, { username: "dt-bob" });
  await saved(alice, "twitch");
  await saved(alice, "vimeo");
  await saved(bob, "twitch");
  await saved(bob, "soundcloud");
  await stage(MIGRATION);
  await runMigrations(db, dir);
});

afterAll(async () => {
  await db.destroy();
  await empty.drop();
  await rm(dir, { recursive: true, force: true });
});

describe(MIGRATION, () => {
  it("deletes every saved Twitch login and keeps every other site's", async () => {
    const rows = await db
      .selectFrom("site_logins")
      .select(["user_id", "site"])
      .orderBy("site")
      .execute();
    expect(rows).toEqual([
      { user_id: bob, site: "soundcloud" },
      { user_id: alice, site: "vimeo" },
    ]);
  });
});
