import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { MediaStore } from "../storage/index.ts";
import type { ModelFile, ModelSpec } from "./models.ts";
import type { Half } from "./protocol.ts";

/**
 * Where a model's files are (docs/smart-search.md "Models"): fetched once from Hugging Face into
 * Uroboros's own storage, under `.models/`, and from there to each replica that runs the model. A
 * file is checked against its pinned checksum on both ways, so nothing else is ever run.
 */

const SITE = "https://huggingface.co";

export const modelKey = (model: ModelSpec, path: string): string => `.models/${model.id}/${path}`;

/** The files one half needs: the pictures' is one file, and the rest are for the words. */
export function filesOf(model: ModelSpec, half: Half): ModelFile[] {
  return model.files.filter((f) => (f.path === model.pictures) === (half === "pictures"));
}

/** Writes `body` to `to`, whole and as `file` is pinned, or not at all. */
async function writeChecked(
  body: ReadableStream<Uint8Array>,
  file: ModelFile,
  to: string,
  signal?: AbortSignal,
): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  const part = `${to}.${randomUUID()}.part`;
  const hash = createHash("sha256");
  const count = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      done(null, chunk);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(body),
      count,
      createWriteStream(part),
      ...(signal === undefined ? [] : [{ signal }]),
    );
    if (hash.digest("hex") !== file.sha256)
      throw new WrongFile(`${file.path} is not the file it should be`);
    await rename(part, to);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}

class WrongFile extends Error {}

const sizeAt = async (path: string): Promise<number | null> =>
  stat(path).then(
    (s) => s.size,
    () => null,
  );

const inStore = async (store: MediaStore, model: ModelSpec, file: ModelFile): Promise<boolean> =>
  (await store.stat(modelKey(model, file.path)))?.size === file.bytes;

/** Whether the store has the whole model. */
export async function modelStored(store: MediaStore, model: ModelSpec): Promise<boolean> {
  const has = await Promise.all(model.files.map((file) => inStore(store, model, file)));
  return has.every(Boolean);
}

export interface FetchModelOptions {
  store: MediaStore;
  model: ModelSpec;
  /** Scratch space for a file on its way. */
  dir: string;
  fetch?: (url: string, init: { signal?: AbortSignal }) => Promise<Response>;
  signal?: AbortSignal;
}

/** Brings the files the store lacks from the model's repository, one after another. */
export async function fetchModel(o: FetchModelOptions): Promise<void> {
  const get = o.fetch ?? ((url, init) => fetch(url, init));
  for (const file of o.model.files) {
    if (await inStore(o.store, o.model, file)) continue;
    const url = `${SITE}/${o.model.repository}/resolve/${o.model.revision}/${file.path}`;
    const res = await get(url, o.signal === undefined ? {} : { signal: o.signal });
    if (!res.ok || res.body === null) throw new Error(`${url} answered ${String(res.status)}`);
    const local = join(o.dir, file.path);
    await writeChecked(res.body, file, local, o.signal);
    await o.store.move(modelKey(o.model, file.path), local, "application/octet-stream");
    await rm(local, { force: true });
  }
}

/**
 * The model's folder on this machine, with the files `half` needs brought from the store when they
 * aren't there yet: a file in its place was checked on its way in.
 */
export async function localFolder(
  o: { store: MediaStore; model: ModelSpec; root: string; signal?: AbortSignal },
  half: Half,
): Promise<string> {
  const folder = join(o.root, o.model.id, o.model.revision.slice(0, 12));
  for (const file of filesOf(o.model, half)) {
    const to = join(folder, file.path);
    if ((await sizeAt(to)) === file.bytes) continue;
    const key = modelKey(o.model, file.path);
    if ((await o.store.stat(key)) === null)
      throw new Error("the smart search model is not fetched yet");
    try {
      await writeChecked((await o.store.open(key)).body, file, to, o.signal);
    } catch (err) {
      // Changed where it was kept: out it goes, and the next fetch brings it again.
      if (err instanceof WrongFile) await o.store.delete(key);
      throw err;
    }
  }
  return folder;
}
