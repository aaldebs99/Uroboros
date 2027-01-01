import type { Kysely } from "kysely";
import { inject } from "vitest";
import { createDb } from "../src/db/kysely.ts";
import type { Database } from "../src/db/schema.ts";
import { TEMPLATE_DB, uniqueTestName, withDatabase } from "./dbUrl.ts";
import { withAdmin } from "./pgAdmin.ts";

/** Postgres error 55006: the template has a session, e.g. a concurrent clone. Retry briefly. */
const OBJECT_IN_USE = "55006";

async function createDatabase(adminUrl: string, name: string, template?: string): Promise<void> {
  const sql = `CREATE DATABASE ${name}${template === undefined ? "" : ` TEMPLATE ${template}`}`;
  await withAdmin(adminUrl, async (admin) => {
    for (let attempt = 0; ; attempt++) {
      try {
        await admin.query(sql);
        return;
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code !== OBJECT_IN_USE || attempt >= 50) throw err;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  });
}

async function dropDatabase(adminUrl: string, name: string): Promise<void> {
  await withAdmin(adminUrl, (admin) => admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
}

/** A database with no template, so it starts completely empty (for the migration runner tests). */
export async function createEmptyDatabase(
  adminUrl: string,
): Promise<{ url: string; drop(): Promise<void> }> {
  const name = uniqueTestName();
  await createDatabase(adminUrl, name);
  return { url: withDatabase(adminUrl, name), drop: () => dropDatabase(adminUrl, name) };
}

export interface TestDb {
  db: Kysely<Database>;
  url: string;
  close(): Promise<void>;
}

/** How long a test's query waits for a connection from its database's pool. */
const TEST_CONNECT_TIMEOUT_MS = 15_000;

export const TestDb = {
  /** Clones the migrated `uroboros_template` into a fresh database. Call `close()` when done. */
  create: (): Promise<TestDb> => cloneTemplate(inject("postgresUrl")),
  /** The same on the Postgres that has the `vector` extension to turn on (docs/smart-search.md). */
  createWithVectors: (): Promise<TestDb> => cloneTemplate(inject("vectorPostgresUrl")),
};

/** Each test database's own URL: there are two servers, and a helper may be handed only the db. */
const urls = new WeakMap<Kysely<Database>, string>();
export const urlOf = (db: Kysely<Database>): string | undefined => urls.get(db);

async function cloneTemplate(adminUrl: string): Promise<TestDb> {
  const name = uniqueTestName();
  await createDatabase(adminUrl, name, TEMPLATE_DB);
  const url = withDatabase(adminUrl, name);
  // A loaded runner's Postgres can take seconds to hand over a connection (a full run clones
  // databases in every worker at once): tests wait for it rather than fail at the server's 2 s.
  const db = createDb(url, undefined, { connectTimeoutMs: TEST_CONNECT_TIMEOUT_MS });
  urls.set(db, url);
  return {
    db,
    url,
    async close() {
      await db.destroy();
      await dropDatabase(adminUrl, name);
    },
  };
}
