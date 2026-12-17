import type { Kysely, Transaction } from "kysely";
import type { Database } from "../src/db/schema.ts";

/**
 * Takes a lock with `lock` in a transaction of its own and holds it until the returned release is
 * called: a write that needs the row waits meanwhile, as one does while the database's disk stalls.
 */
export async function holdRowLock(
  db: Kysely<Database>,
  lock: (trx: Transaction<Database>) => Promise<unknown>,
): Promise<() => Promise<void>> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held!: () => void;
  const holding = new Promise<void>((resolve) => {
    held = resolve;
  });
  const done = db.transaction().execute(async (trx) => {
    await lock(trx);
    held();
    await released;
  });
  await Promise.race([holding, done]);
  return async () => {
    release();
    await done;
  };
}

/** What `promise` comes to within `ms`, or "still waiting". */
export function within<T>(promise: Promise<T>, ms: number): Promise<T | "still waiting"> {
  return Promise.race([
    promise,
    new Promise<"still waiting">((resolve) => {
      setTimeout(() => {
        resolve("still waiting");
      }, ms);
    }),
  ]);
}
