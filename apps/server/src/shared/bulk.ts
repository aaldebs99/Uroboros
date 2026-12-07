import type { Kysely, Transaction } from "kysely";
import type { Database } from "../db/schema.ts";
import { ApiError } from "../api/errors.ts";

/**
 * Acting on many of one kind at once, all or nothing (docs/automation.md#editing-several-at-once):
 * the pieces any list's bulk routes share. Check what can be checked first, outside the
 * transaction (`onceEach`), then write every item in one (`inOneTransaction`).
 */

/**
 * Every id's row, in the order asked. The rows come from the caller's own query, so an id that is
 * missing or someone else's finds none, and refuses the whole request as not found (as one
 * item's route does).
 */
export function everyRow<Row extends { id: string }>(
  ids: readonly string[],
  rows: readonly Row[],
  noun: string,
): Row[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => {
    const row = byId.get(id);
    if (row === undefined) throw new ApiError("not_found", `no such ${noun}`);
    return row;
  });
}

/**
 * Runs `each` for every item, in order, inside one transaction: a throw rolls every item back.
 * `after` runs once all of it committed (events to publish). Sort items that lock rows by id, so
 * two requests never take the same locks in opposite orders.
 */
export async function inOneTransaction<T, R>(
  db: Kysely<Database>,
  items: readonly T[],
  each: (tx: Transaction<Database>, item: T) => Promise<R>,
  after?: (results: readonly R[]) => Promise<void>,
): Promise<R[]> {
  const results = await db.transaction().execute(async (tx) => {
    const done: R[] = [];
    for (const item of items) done.push(await each(tx, item));
    return done;
  });
  if (after !== undefined) await after(results);
  return results;
}

/**
 * Runs `work` in a transaction of its own, or inside the one `db` already is: so a one-item write
 * that must be atomic (`replaceTags`, `saveOwnDetails`) also runs as one step of a bulk's.
 */
export function inTransaction<R>(
  db: Kysely<Database>,
  work: (tx: Kysely<Database>) => Promise<R>,
): Promise<R> {
  return db.isTransaction ? work(db) : db.transaction().execute(work);
}

/**
 * Runs each distinct check once per request (one pattern, profile or schedule on many items); a
 * check that failed fails again, as its first caller is refused anyway.
 */
export function onceEach(): (key: string, check: () => void | Promise<void>) => Promise<void> {
  const passed = new Set<string>();
  return async (key, check) => {
    if (passed.has(key)) return;
    await check();
    passed.add(key);
  };
}
