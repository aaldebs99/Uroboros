import { join } from "node:path";
import type { InferenceSession, Tensor } from "onnxruntime-node";
import { KNOWN_ANSWERS, knownPicture } from "./known.ts";
import type { ModelSpec } from "./models.ts";
import { stillsOf, type GridShape } from "./pixels.ts";

/**
 * The two halves of a model (docs/smart-search.md "Models"), each opened in a process of its own
 * (`embedderMain.ts`): the runtime blocks its process while it reads, which the server's may not.
 */

/** The parts of ONNX Runtime used here; tests stand one in. */
export interface Runtime {
  Tensor: typeof Tensor;
  create: (file: string, options: InferenceSession.SessionOptions) => Promise<InferenceSession>;
}

interface OpenOptions {
  runtime: Runtime;
  model: ModelSpec;
  /** Where the model's files are, on this machine. */
  folder: string;
  threads: number;
}

/** The tokens the model was trained to read at once: shorter words are padded, longer ones cut. */
const TOKENS = 64;
/** Stills read in one go: few, so a replica shutting down waits little. */
const BATCH = 5;
/** How far a GPU's numbers may be from the right ones: rounding, never another answer. */
const TOLERANCE = 0.01;

/** `v` at length 1, as every vector is kept: their product is then the cosine between them. */
function unit(v: Float32Array): Float32Array {
  let sum = 0;
  for (const x of v) sum += x * x;
  const length = Math.sqrt(sum) || 1;
  return v.map((x) => x / length);
}

/** A session's vectors, `n` of them, from the output both halves name alike. */
async function vectorsOf(
  session: InferenceSession,
  feeds: InferenceSession.FeedsType,
  n: number,
  dimensions: number,
): Promise<Float32Array[]> {
  const out = (await session.run(feeds))["pooler_output"];
  if (out === undefined) throw new Error("the model gave no vectors");
  const data = out.data as Float32Array;
  return Array.from({ length: n }, (_, i) =>
    unit(data.slice(i * dimensions, (i + 1) * dimensions)),
  );
}

export interface Words {
  read: (words: string) => Promise<Float32Array>;
}

/** Opens the half that reads words, always on the CPU, so a replica without a GPU can search. */
export async function openWords(
  o: OpenOptions & { encode: (text: string) => readonly number[] },
): Promise<Words> {
  const session = await o.runtime.create(join(o.folder, o.model.text), {
    executionProviders: ["cpu"],
    intraOpNumThreads: o.threads,
    interOpNumThreads: 1,
    // One short reading at a time: what it needs between is not worth keeping.
    enableCpuMemArena: false,
  });
  return {
    async read(words) {
      const ids = o.encode(words.toLowerCase());
      const tokens = new BigInt64Array(TOKENS);
      for (let i = 0; i < Math.min(ids.length, TOKENS); i++) tokens[i] = BigInt(ids[i] ?? 0);
      // Cut short, it still ends with its end mark.
      if (ids.length > TOKENS) tokens[TOKENS - 1] = BigInt(ids.at(-1) ?? 0);
      const input = new o.runtime.Tensor("int64", tokens, [1, TOKENS]);
      const [vector] = await vectorsOf(session, { input_ids: input }, 1, o.model.dimensions);
      if (vector === undefined) throw new Error("the model gave no vector");
      return vector;
    },
  };
}

export interface Pictures {
  /** The stills `which` of a grid decoded to 8-bit RGB. */
  read: (rgb: Uint8Array, grid: GridShape, which: readonly number[]) => Promise<Float32Array[]>;
}

/**
 * Opens the half that reads pictures. With `gpu`, on the GPU once it gives the known answer to a
 * known picture (`known.ts`): WebGPU is experimental in the runtime, and can be wrong without an
 * error. Otherwise, and on any trouble (`onRefused`), on the CPU.
 */
export async function openPictures(
  o: OpenOptions & {
    gpu: boolean;
    known?: readonly number[];
    onRefused?: (why: string) => void;
  },
): Promise<Pictures> {
  const { side, dimensions } = o.model;
  const open = (provider: "cpu" | "webgpu") =>
    o.runtime.create(join(o.folder, o.model.pictures), {
      executionProviders: [provider],
      intraOpNumThreads: o.threads,
      interOpNumThreads: 1,
    });
  const readAll = (session: InferenceSession, pixels: Float32Array, n: number) =>
    vectorsOf(
      session,
      { pixel_values: new o.runtime.Tensor("float32", pixels, [n, 3, side, side]) },
      n,
      dimensions,
    );
  const onGpu = async (): Promise<InferenceSession | null> => {
    const known = o.known ?? KNOWN_ANSWERS[o.model.id];
    if (known === undefined) return null;
    let session: InferenceSession | null = null;
    let why = "the GPU gave the wrong answer to a known picture";
    try {
      session = await open("webgpu");
      const [answer] = await readAll(session, knownPicture(side), 1);
      if (known.every((x, i) => Math.abs(x - (answer?.[i] ?? Infinity)) <= TOLERANCE))
        return session;
    } catch (err) {
      why = err instanceof Error ? err.message : String(err);
    }
    // With it goes its copy of the weights.
    await session?.release().catch(() => undefined);
    o.onRefused?.(why);
    return null;
  };
  const session = (o.gpu ? await onGpu() : null) ?? (await open("cpu"));
  return {
    async read(rgb, grid, which) {
      const out: Float32Array[] = [];
      for (let i = 0; i < which.length; i += BATCH) {
        const some = which.slice(i, i + BATCH);
        out.push(...(await readAll(session, stillsOf(rgb, grid, some, side), some.length)));
      }
      return out;
    },
  };
}
