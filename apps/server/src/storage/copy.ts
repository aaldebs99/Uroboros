import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { Kysely, NotNull } from "kysely";
import type { Database } from "../db/schema.ts";
import { scrubSheetKey } from "../previews/scrub.ts";
import { openScratch, type Scratch } from "../worker/scratch.ts";
import { contentTypeOf } from "./contentType.ts";
import type { MediaStore } from "./store.ts";

/**
 * Copying a library's files to another store, for moving between S3 and a filesystem
 * (docs/downloads.md "Moving between S3 and a filesystem"). Both keep every file under the same
 * key, so a copy is the file and nothing else: no row changes. Run again, it copies only what the
 * other store lacks, which is how the second pass, with the server stopped, catches up.
 */

/**
 * Every key a row points at, once, sorted: renditions, media's sidecars, subtitles, uploads being
 * filed, finished copies, live channels' thumbnails and scrub previews' grids. A stream's parts and
 * a playback session's segments are short-lived and in no row.
 */
export async function referencedKeys(db: Kysely<Database>): Promise<string[]> {
  const rows = await db
    .selectFrom("renditions")
    .select("storage_key as key")
    .union(
      db
        .selectFrom("media")
        .select("thumbnail_key as key")
        .where("thumbnail_key", "is not", null)
        .$narrowType<{ key: NotNull }>(),
    )
    .union(
      db
        .selectFrom("media")
        .select("info_key as key")
        .where("info_key", "is not", null)
        .$narrowType<{ key: NotNull }>(),
    )
    .union(
      db
        .selectFrom("media")
        .select("preview_key as key")
        .where("preview_key", "is not", null)
        .$narrowType<{ key: NotNull }>(),
    )
    .union(db.selectFrom("subtitles").select("storage_key as key"))
    // An upload being filed: a filed one's files are its rendition's and media's, a failed one's
    // are dropped, and one still arriving is parts that can't finish across a move.
    .union(db.selectFrom("uploads").select("storage_key as key").where("state", "=", "processing"))
    .union(
      db
        .selectFrom("uploads")
        .select("thumbnail_key as key")
        .where("state", "=", "processing")
        .where("thumbnail_key", "is not", null)
        .$narrowType<{ key: NotNull }>(),
    )
    .union(
      db
        .selectFrom("exports")
        .select("storage_key as key")
        .where("storage_key", "is not", null)
        .$narrowType<{ key: NotNull }>(),
    )
    .union(
      db
        .selectFrom("stream_channels")
        .select("live_thumbnail_key as key")
        .where("live_thumbnail_key", "is not", null)
        .$narrowType<{ key: NotNull }>(),
    )
    .execute();
  // A row stands for its grids, 0 to `sheets - 1`.
  const scrubs = await db.selectFrom("scrub_previews").select(["media_id", "sheets"]).execute();
  const grids = scrubs.flatMap((s) =>
    Array.from({ length: s.sheets }, (_, n) => scrubSheetKey(s.media_id, n)),
  );
  return [...rows.map((r) => r.key), ...grids].sort();
}

export interface CopyResult {
  /** Files copied (or, in a dry run, that would be), and their bytes. */
  copied: number;
  bytes: number;
  /** Files the other store already held at the same size. */
  present: number;
  /** Keys a row points at that the source doesn't hold, sorted. */
  missing: string[];
  /** Files that could not be copied, and why, sorted by key. */
  failed: { key: string; error: string }[];
}

export interface CopyOptions {
  db: Kysely<Database>;
  from: MediaStore;
  to: MediaStore;
  /**
   * Where a file from a store with no local path (S3) waits on its way to the other one, in a run
   * folder of its own (`openScratch`): on the target's disk, so it is renamed into place.
   */
  workDir: string;
  /** Files copied at once; 4 unless said. */
  concurrency?: number;
  /** Only look: stat both stores, count what would be copied, write nothing. */
  dryRun?: boolean;
  /** After each file: how many are done, of how many. */
  onProgress?: (done: number, total: number) => void;
}

const DEFAULT_CONCURRENCY = 4;

type Outcome = { kind: "copied"; bytes: number } | { kind: "present" } | { kind: "missing" };

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Puts the source's `key` into the target, then checks the target holds `size` bytes. */
async function transfer(
  key: string,
  size: number,
  opts: CopyOptions,
  scratch: () => Promise<Scratch>,
): Promise<void> {
  const type = contentTypeOf(extname(key).slice(1));
  const local = opts.from.localPath(key);
  if (local !== null) {
    await opts.to.put(key, local, type);
  } else {
    const temp = join((await scratch()).dir, randomUUID());
    try {
      const { body } = await opts.from.open(key);
      await pipeline(Readable.fromWeb(body as NodeReadableStream), createWriteStream(temp));
      await opts.to.move(key, temp, type);
    } finally {
      await rm(temp, { force: true });
    }
  }
  const stored = await opts.to.stat(key);
  if (stored?.size !== size) {
    const held = stored === null ? "nothing" : `${String(stored.size)} bytes`;
    throw new Error(`the copy holds ${held}, not ${String(size)} bytes`);
  }
}

async function copyOne(
  key: string,
  opts: CopyOptions,
  scratch: () => Promise<Scratch>,
): Promise<Outcome> {
  const source = await opts.from.stat(key);
  if (source === null) return { kind: "missing" };
  if ((await opts.to.stat(key))?.size === source.size) return { kind: "present" };
  if (opts.dryRun !== true) await transfer(key, source.size, opts, scratch);
  return { kind: "copied", bytes: source.size };
}

/**
 * Copies every file a row points at from `from` to `to`, under the same key, a few at once. A file
 * the target holds at the same size is left; one the source lacks, or that fails, is named in the
 * result and the rest go on. Never deletes anything from either store.
 */
export async function copyStore(opts: CopyOptions): Promise<CopyResult> {
  const keys = await referencedKeys(opts.db);
  const result: CopyResult = { copied: 0, bytes: 0, present: 0, missing: [], failed: [] };
  let opened: Promise<Scratch> | undefined;
  const scratch = () => (opened ??= openScratch(opts.workDir, "storage-copy"));
  let next = 0;
  let done = 0;
  const worker = async () => {
    for (let i = next++; i < keys.length; i = next++) {
      const key = keys[i] ?? "";
      try {
        const outcome = await copyOne(key, opts, scratch);
        if (outcome.kind === "copied") {
          result.copied++;
          result.bytes += outcome.bytes;
        } else if (outcome.kind === "present") result.present++;
        else result.missing.push(key);
      } catch (err) {
        result.failed.push({ key, error: messageOf(err) });
      }
      opts.onProgress?.(++done, keys.length);
    }
  };
  try {
    const workers = Math.max(1, Math.min(opts.concurrency ?? DEFAULT_CONCURRENCY, keys.length));
    await Promise.all(Array.from({ length: workers }, worker));
  } finally {
    if (opened !== undefined) await (await opened).dispose();
  }
  result.missing.sort();
  result.failed.sort((a, b) => a.key.localeCompare(b.key));
  return result;
}
