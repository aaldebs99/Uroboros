import { sql, type Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { URO_VECS } from "../shared/lockKeys.ts";

/**
 * Where the stills' vectors are (docs/smart-search.md "The extension"): a table of pgvector's
 * `halfvec`, one row per still. It needs the `vector` extension, which a database may not have and
 * whose turning on may take an admin, so no migration makes it: the server does, once it can.
 */

/** Postgres's `insufficient_privilege`. */
const NOT_ALLOWED = "42501";
/** Rows an insert carries: a vector is up to 1152 numbers, as text. */
const ROWS = 50;

/** The version of the extension this database uses, and the one its server has; null for none. */
export interface Extension {
  installed: string | null;
  offered: string | null;
}

/** The first version with `halfvec`. */
const LEAST = { major: 0, minor: 7 };

function isOld(version: string): boolean {
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return major < LEAST.major || (major === LEAST.major && minor < LEAST.minor);
}

/** Whether the version this database uses, or else would turn on, is too old for smart search. */
export function tooOld({ installed, offered }: Extension): boolean {
  const version = installed ?? offered;
  return version !== null && isOld(version);
}

/** Whether `ALTER EXTENSION vector UPDATE` is due: to another version, and one that will do. */
export const updatable = ({ installed, offered }: Extension): boolean =>
  installed !== null && offered !== null && installed !== offered && !isOld(offered);

export async function extensionOf(db: Kysely<Database>): Promise<Extension> {
  const { rows } = await sql<Extension>`
    SELECT (SELECT extversion FROM pg_extension WHERE extname = 'vector') AS installed,
      (SELECT default_version FROM pg_available_extensions WHERE name = 'vector') AS offered
  `.execute(db);
  return rows[0] ?? { installed: null, offered: null };
}

async function tableMade(db: Kysely<Database>): Promise<boolean> {
  const { rows } = await sql<{ made: boolean }>`
    SELECT to_regclass('picture_vectors') IS NOT NULL AS made`.execute(db);
  return rows[0]?.made === true;
}

/**
 * Turns the extension on where this user may, and makes the table. False while there is no
 * extension, or only one too old, or an admin has to turn it on: everything but smart search goes on without. A table
 * made before is left alone: this is asked again and again, and changing the table would wait for
 * whatever reads it (a backup), with every search waiting behind.
 */
export async function prepareVectors(db: Kysely<Database>): Promise<boolean> {
  const extension = await extensionOf(db);
  const { installed, offered } = extension;
  if ((installed === null && offered === null) || tooOld(extension)) return false;
  if (installed !== null && (await tableMade(db))) return true;
  try {
    await db.transaction().execute(async (tx) => {
      // Replicas that start together would collide in the catalog.
      await sql`SELECT pg_advisory_xact_lock(${URO_VECS})`.execute(tx);
      if (installed === null) await sql`CREATE EXTENSION IF NOT EXISTS vector`.execute(tx);
      // Readings tell of vectors: with their table gone (a restore without the extension), none hold.
      if (!(await tableMade(tx))) await tx.deleteFrom("picture_readings").execute();
      await sql`
        CREATE TABLE IF NOT EXISTS picture_vectors (
          media_id UUID NOT NULL REFERENCES media (id) ON DELETE CASCADE,
          model TEXT NOT NULL,
          still INTEGER NOT NULL,
          at_s REAL NOT NULL,
          v halfvec NOT NULL,
          PRIMARY KEY (media_id, model, still)
        )`.execute(tx);
      // In the row, whatever its length: a search reads every one of them.
      await sql`ALTER TABLE picture_vectors ALTER COLUMN v SET STORAGE PLAIN`.execute(tx);
    });
    return true;
  } catch (err) {
    if ((err as { code?: string }).code === NOT_ALLOWED) return false;
    throw err;
  }
}

/** A vector as the extension reads it. */
export const asVector = (v: Float32Array): string =>
  `[${Array.from(v, (x) => x.toFixed(6)).join(",")}]`;

/** A still's vector, and the second of the video it stands for. */
export interface StillVector {
  still: number;
  atS: number;
  vector: Float32Array;
}

/** Keeps a video's vectors, in place of any it had; nothing for a video gone meanwhile. */
export async function storeVectors(
  db: Kysely<Database>,
  mediaId: string,
  model: string,
  stills: readonly StillVector[],
): Promise<void> {
  await db.transaction().execute(async (tx) => {
    const media = await tx
      .selectFrom("media")
      .select("id")
      .where("id", "=", mediaId)
      .forKeyShare()
      .executeTakeFirst();
    if (media === undefined) return;
    await tx.deleteFrom("picture_vectors").where("media_id", "=", mediaId).execute();
    for (let i = 0; i < stills.length; i += ROWS) {
      const rows = stills
        .slice(i, i + ROWS)
        .map(
          (s) =>
            sql`(${mediaId}::uuid, ${model}, ${s.still}::integer, ${s.atS}::real, ${asVector(s.vector)}::halfvec)`,
        );
      await sql`INSERT INTO picture_vectors (media_id, model, still, at_s, v) VALUES ${sql.join(rows)}`.execute(
        tx,
      );
    }
    await markRead(tx, mediaId, model, { stills: stills.length, failed: false });
  });
}

/** Says a video's stills were read by `model`, or that they can't be (`failed`). */
export async function markRead(
  db: Kysely<Database>,
  mediaId: string,
  model: string,
  { stills, failed }: { stills: number; failed: boolean },
): Promise<void> {
  const values = {
    model,
    stills,
    read_at: sql<Date>`now()`,
    failed_at: failed ? sql<Date>`now()` : null,
  };
  await db
    .insertInto("picture_readings")
    .values({ media_id: mediaId, ...values })
    .onConflict((oc) => oc.column("media_id").doUpdateSet(values))
    .execute();
}
