import { sql } from "kysely";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { silentProxy } from "../../test/silentProxy.ts";
import { TestDb } from "../../test/testDb.ts";
import { createDb } from "./kysely.ts";

let testDb: TestDb;

beforeEach(async () => {
  testDb = await TestDb.create();
});

afterEach(async () => {
  await testDb.close();
});

describe("createDb", () => {
  it("survives the socket of a checked-out client closing mid-query", async () => {
    const uncaught: unknown[] = [];
    const onUncaught = (e: unknown) => uncaught.push(e);
    process.on("uncaughtException", onUncaught);
    const proxy = await silentProxy(testDb.url);
    const db = createDb(proxy.url, pino({ level: "silent" }));
    try {
      await sql`SELECT 1`.execute(db);
      const sleeping = sql`SELECT pg_sleep(10)`.execute(db);
      sleeping.catch(() => undefined);
      await new Promise((r) => setTimeout(r, 100));
      // The connection dies under the query, with no error message first: pg rejects the query
      // and then emits 'error' on a client the pool has handed out.
      await proxy.close();
      await expect(sleeping).rejects.toThrow(/Connection terminated unexpectedly/);
      await new Promise((r) => setTimeout(r, 100));
      expect(uncaught).toEqual([]);
    } finally {
      process.off("uncaughtException", onUncaught);
      await db.destroy();
    }
  });

  it("waits for a pool's connection as long as it is told, 2 s unless told", async () => {
    const quiet = pino({ level: "silent" });
    // One connection, held 2.5 s: a second query waits for it.
    const held = async (db: ReturnType<typeof createDb>) => {
      const holding = sql`SELECT pg_sleep(2.5)`.execute(db);
      await new Promise((r) => setTimeout(r, 100));
      const waiting = sql`SELECT 1 AS one`.execute(db);
      // Heard at once: a hasty pool rejects it while the first query still sleeps.
      waiting.catch(() => undefined);
      await holding;
      return waiting;
    };
    const patient = createDb(testDb.url, quiet, { max: 1, connectTimeoutMs: 5000 });
    const hasty = createDb(testDb.url, quiet, { max: 1 });
    try {
      expect((await held(patient)).rows).toEqual([{ one: 1 }]);
      await expect(held(hasty)).rejects.toThrow(/timeout/i);
    } finally {
      await patient.destroy();
      await hasty.destroy();
    }
  });
});
