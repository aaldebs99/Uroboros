import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SmartSearchStatus } from "@uroboros/contract";
import { sql, type Kysely } from "kysely";
import type { Logger } from "pino";
import type { SmartSearchConfig } from "../config.ts";
import type { Database } from "../db/schema.ts";
import type { MediaStore } from "../storage/index.ts";
import { createEmbedder, type Embedder } from "./embedder.ts";
import { localFolder, modelStored } from "./modelFiles.ts";
import { MODELS, type ModelSpec } from "./models.ts";
import { extensionOf, prepareVectors, tooOld } from "./vectors.ts";

/**
 * Smart search on this replica (docs/smart-search.md): whether it can run, the words of a search as
 * a vector, and how far the library is. Made only while `UROBOROS_SMART_SEARCH` is on.
 */

/** What a search looks for in the pictures. */
export interface PictureQuery {
  model: ModelSpec;
  vector: Float32Array;
}

export interface SmartSearch {
  readonly model: ModelSpec;
  readonly embedder: Embedder;
  /** What it still needs; `on` once there is nothing. */
  state: () => Promise<SmartSearchStatus["state"]>;
  /** Whether it was on when last looked, at once; it looks again behind the answer. */
  isOn: () => boolean;
  /**
   * `q` as what to look for in the pictures. Null when it isn't on, when `q` has a "quoted phrase"
   * (exact words), or when the model can't say in time: the search then goes by words alone.
   */
  lookFor: (q: string) => Promise<PictureQuery | null>;
  status: () => Promise<SmartSearchStatus>;
  close: () => Promise<void>;
}

export interface SmartSearchOptions {
  db: Kysely<Database>;
  store: MediaStore;
  config: SmartSearchConfig;
  logger: Logger;
  /** Tests stand one in. */
  embedder?: Embedder;
  model?: ModelSpec;
  /** How long a search waits for smart search: for what it needs, and its words' vector. */
  lookWithinMs?: number;
}

/** What it needs is looked at again after this long: an admin may have just turned it on. */
const LOOK_AGAIN_MS = 15_000;
/** Opening the model takes a second or so; a search never waits much longer for it. */
const LOOK_WITHIN_MS = 5000;

/** Each replica's copy of the model, on its own disk: the processes read it as they start. */
const MODELS_ROOT = join(tmpdir(), "uroboros-models");

/** Smart search as the settings have it: null while it is off. */
export const smartSearchFor = (
  config: SmartSearchConfig | null,
  o: Pick<SmartSearchOptions, "db" | "store" | "logger">,
): SmartSearch | null => (config === null ? null : createSmartSearch({ ...o, config }));

export function createSmartSearch(o: SmartSearchOptions): SmartSearch {
  const model = o.model ?? MODELS[o.config.model];
  const embedder =
    o.embedder ??
    createEmbedder({
      model: o.config.model,
      threads: o.config.threads,
      gpu: o.config.gpu,
      folderOf: (half, signal) =>
        localFolder({ store: o.store, model, root: MODELS_ROOT, signal }, half),
      onGpuRefused: (why) => {
        o.logger.warn({ why }, "smart search can't use the GPU; reading stills on the CPU");
      },
    });
  let last: { at: number; state: Promise<SmartSearchStatus["state"]> } | null = null;
  let on = false;
  const look = async (): Promise<SmartSearchStatus["state"]> => {
    if (!(await prepareVectors(o.db))) return "no_extension";
    return (await modelStored(o.store, model)) ? "on" : "fetching_model";
  };
  const state = () => {
    if (last === null || Date.now() - last.at >= LOOK_AGAIN_MS) {
      const looking = look();
      last = { at: Date.now(), state: looking };
      looking.then(
        (found) => {
          on = found === "on";
        },
        () => {
          last = null;
        },
      );
    }
    return last.state;
  };
  const read = async (words: string): Promise<PictureQuery | null> =>
    (await state()) === "on" ? { model, vector: await embedder.words(words) } : null;
  return {
    model,
    embedder,
    state,
    isOn() {
      state().catch(() => undefined);
      return on;
    },
    async lookFor(q) {
      if (q.includes('"')) return null;
      try {
        return await within(read(q.trim()), o.lookWithinMs ?? LOOK_WITHIN_MS);
      } catch (err) {
        o.logger.warn({ err }, "a search went by words alone: smart search could not read them");
        return null;
      }
    },
    async status() {
      // First: looking may turn the extension on.
      const now = await state();
      const [extension, counts] = await Promise.all([
        extensionStatus(o.db),
        readSoFar(o.db, model.id),
      ]);
      return { state: now, model: o.config.model, extension, ...counts };
    },
    close: () => embedder.close(),
  };
}

/** The extension as the status has it. */
async function extensionStatus(db: Kysely<Database>): Promise<SmartSearchStatus["extension"]> {
  const extension = await extensionOf(db);
  return { ...extension, tooOld: tooOld(extension) };
}

/** What smart search says of itself while it is off. */
export async function offStatus(db: Kysely<Database>): Promise<SmartSearchStatus> {
  return {
    state: "off",
    model: null,
    extension: await extensionStatus(db),
    videosRead: 0,
    videosWithStills: 0,
  };
}

async function readSoFar(db: Kysely<Database>, model: string) {
  const { rows } = await sql<{ read: string; stills: string }>`
    SELECT count(*) AS stills, count(r.media_id) AS read
    FROM scrub_previews s
      LEFT JOIN picture_readings r
        ON r.media_id = s.media_id AND r.model = ${model} AND r.failed_at IS NULL`.execute(db);
  return {
    videosRead: Number(rows[0]?.read ?? 0),
    videosWithStills: Number(rows[0]?.stills ?? 0),
  };
}

/** `p`, or an error once `ms` have passed; `p` goes on, so the next search finds its answer. */
async function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`smart search took longer than ${String(ms)} ms`));
    }, ms);
  });
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}
