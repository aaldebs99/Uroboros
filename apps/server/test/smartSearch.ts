import { createHash } from "node:crypto";
import type { Kysely } from "kysely";
import { pino } from "pino";
import { vi } from "vitest";
import type { Database } from "../src/db/schema.ts";
import type { Embedder } from "../src/smartSearch/embedder.ts";
import { modelKey } from "../src/smartSearch/modelFiles.ts";
import { MODELS, type ModelSpec } from "../src/smartSearch/models.ts";
import { createSmartSearch, type SmartSearch } from "../src/smartSearch/service.ts";
import type { MediaStore } from "../src/storage/index.ts";

/** A model of two numbers and two small files, in place of the real gigabytes. */
const text = "weights";
const file = (path: string) => ({
  path,
  bytes: text.length,
  sha256: createHash("sha256").update(text).digest("hex"),
});
export const TINY_MODEL: ModelSpec = {
  ...MODELS.base,
  id: "tiny",
  files: [file("pictures.onnx"), file("words.onnx")],
  pictures: "pictures.onnx",
  text: "words.onnx",
  dimensions: 2,
  closeness: { least: 0.5, best: 0.9 },
};

/** A unit vector at `degrees`: two are as close as the cosine of the angle between them. */
export const at = (degrees: number): Float32Array => {
  const r = (degrees * Math.PI) / 180;
  return Float32Array.from([Math.cos(r), Math.sin(r)]);
};

/** An embedder that answers every word at 0 degrees, and every still at 10 times its number. */
export function fakeEmbedder() {
  return {
    words: vi.fn<Embedder["words"]>(() => Promise.resolve(at(0))),
    pictures: vi.fn<Embedder["pictures"]>((_file, _grid, which) =>
      Promise.resolve(which.map((n) => at(n * 10))),
    ),
    close: vi.fn(() => Promise.resolve()),
  };
}

/** Smart search on `db` and `store`, its model there already unless `fetched` is false. */
export async function smartSearchOn(
  db: Kysely<Database>,
  store: MediaStore,
  { fetched = true, lookWithinMs = 1000 }: { fetched?: boolean; lookWithinMs?: number } = {},
): Promise<{ smart: SmartSearch; embedder: ReturnType<typeof fakeEmbedder> }> {
  if (fetched) {
    for (const f of TINY_MODEL.files)
      await store.putBytes(modelKey(TINY_MODEL, f.path), Buffer.from(text), "text/plain");
  }
  const embedder = fakeEmbedder();
  const smart = createSmartSearch({
    db,
    store,
    config: { model: "base", gpu: false, threads: 1 },
    logger: pino({ level: "silent" }),
    embedder,
    model: TINY_MODEL,
    lookWithinMs,
  });
  return { smart, embedder };
}
