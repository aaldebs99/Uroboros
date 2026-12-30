import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOTICE_TOPICS, PUSH_TOPICS, type PushTopic, TOAST_TOPICS } from "@uroboros/contract";
import { sql, type Kysely } from "kysely";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { createEmptyDatabase } from "../../test/testDb.ts";
import { createDb } from "../db/kysely.ts";
import type { Database } from "../db/schema.ts";
import { getPrefs } from "../push/prefs.ts";
import { defaultMigrationsDir } from "./dir.ts";
import { runMigrations } from "./runner.ts";

/**
 * 20261230201746_choose_notifications.sql, applied over the release before it with choices in the
 * table: each of the three old switches becomes the kinds it covered, for pushes alone (the switches
 * never touched the bell).
 */

const MIGRATION = "20261230201746_choose_notifications.sql";

let empty: Awaited<ReturnType<typeof createEmptyDatabase>>;
let db: Kysely<Database>;
let dir: string;

const people: Record<"noDownloads" | "noPeople" | "all" | "unset", string> = {
  noDownloads: "",
  noPeople: "",
  all: "",
  unset: "",
};

/** The release before's own write (`setPrefs` as it was). */
const oldWrite = (userId: string, downloads: boolean, shares: boolean, groups: boolean) =>
  sql`INSERT INTO notification_prefs (user_id, downloads, shares, groups)
      VALUES (${userId}, ${downloads}, ${shares}, ${groups})
      ON CONFLICT (user_id) DO UPDATE
      SET downloads = excluded.downloads, shares = excluded.shares, groups = excluded.groups`.execute(
    db,
  );

beforeAll(async () => {
  empty = await createEmptyDatabase(inject("postgresUrl"));
  db = createDb(empty.url);
  dir = await mkdtemp(join(tmpdir(), "uroboros-migration-"));
  const from = defaultMigrationsDir();
  const stage = (name: string) => copyFile(join(from, name), join(dir, name));
  const files = (await readdir(from)).filter((f) => f.endsWith(".sql"));
  for (const f of files.filter((f) => f < MIGRATION)) await stage(f);
  await runMigrations(db, dir);
  for (const who of ["noDownloads", "noPeople", "all", "unset"] as const) {
    people[who] = (await signedIn(db, { username: `cn-${who.toLowerCase()}` })).userId;
  }
  await oldWrite(people.noDownloads, false, true, true);
  await oldWrite(people.noPeople, true, false, false);
  await oldWrite(people.all, true, true, true);
  for (const f of files.filter((f) => f >= MIGRATION)) await stage(f);
  await runMigrations(db, dir);
});

afterAll(async () => {
  await db.destroy();
  await empty.drop();
  await rm(dir, { recursive: true, force: true });
});

const except = (topics: readonly string[], off: readonly string[]) =>
  Object.fromEntries(topics.map((t) => [t, !off.includes(t)]));
const pushesWithout = (...off: PushTopic[]) => ({
  bell: except(NOTICE_TOPICS, []),
  push: except(PUSH_TOPICS, off),
  toast: except(TOAST_TOPICS, []),
});

describe(MIGRATION, () => {
  it("keeps the pushes someone turned off, off", async () => {
    expect(await getPrefs(db, people.noDownloads)).toEqual(
      pushesWithout("finished", "failed", "copies", "large_downloads", "recordings"),
    );
    expect(await getPrefs(db, people.noPeople)).toEqual(pushesWithout("shares", "groups"));
  });

  it("leaves everyone else with everything", async () => {
    expect(await getPrefs(db, people.all)).toEqual(pushesWithout());
    expect(await getPrefs(db, people.unset)).toEqual(pushesWithout());
  });

  it("still takes the release before's writes", async () => {
    const { userId } = await signedIn(db, { username: "cn-late" });
    await oldWrite(userId, false, true, true);
    await oldWrite(userId, true, true, true);
    expect(await getPrefs(db, userId)).toEqual(pushesWithout());
  });
});
