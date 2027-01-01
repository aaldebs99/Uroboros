import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Tokenizer } from "@huggingface/tokenizers";
import { openPictures, openWords, type Runtime } from "./engine.ts";
import { MODELS, SMART_SEARCH_MODELS, type ModelSpec } from "./models.ts";
import type { Answer, Ask, EmbedderStart } from "./protocol.ts";

/**
 * One half of a model in a process of its own (`bin/embedder.ts`), started and stopped by the
 * replica (`embedder.ts`). It answers one question at a time, in order, and ends when the replica
 * closes the channel or goes.
 */

function modelOf(start: EmbedderStart): ModelSpec {
  const name = SMART_SEARCH_MODELS.find((m) => m === start.model);
  if (name === undefined) throw new Error(`no model named ${start.model}`);
  return MODELS[name];
}

async function encoder(folder: string): Promise<(text: string) => readonly number[]> {
  const read = async (file: string) =>
    JSON.parse(await readFile(join(folder, file), "utf8")) as Record<string, unknown>;
  const [vocabulary, config] = await Promise.all([
    read("tokenizer.json"),
    read("tokenizer_config.json"),
  ]);
  const tokenizer = new Tokenizer(vocabulary, config);
  return (text) => tokenizer.encode(text).ids;
}

/** What answers the questions: opened at the first one, so a process that can't says why to it. */
function answers(start: EmbedderStart, say: (a: Answer) => void) {
  const model = modelOf(start);
  const runtime = async (): Promise<Runtime> => {
    const ort = await import("onnxruntime-node");
    return {
      Tensor: ort.Tensor,
      create: (file, options) => ort.InferenceSession.create(file, options),
    };
  };
  const shared = async () => ({
    runtime: await runtime(),
    model,
    folder: start.folder,
    threads: start.threads,
  });
  if (start.half === "words") {
    const opening = (async () =>
      openWords({ ...(await shared()), encode: await encoder(start.folder) }))();
    opening.catch(() => undefined);
    return async (ask: Ask) => {
      if (!("words" in ask)) throw new Error("this process reads words");
      return [await (await opening).read(ask.words)];
    };
  }
  const opening = (async () =>
    openPictures({
      ...(await shared()),
      gpu: start.gpu,
      onRefused: (gpuRefused) => {
        say({ gpuRefused });
      },
    }))();
  opening.catch(() => undefined);
  return async (ask: Ask) => {
    if ("words" in ask) throw new Error("this process reads pictures");
    return (await opening).read(await readFile(ask.file), ask.grid, ask.which);
  };
}

/** Runs until the replica lets go; resolves with the exit code. */
export function main(argv: string[]): Promise<number> {
  const send = process.send?.bind(process);
  if (send === undefined || argv[0] === undefined) {
    console.error("embedder: started by the server, never by hand");
    return Promise.resolve(2);
  }
  const say = (a: Answer) => {
    send(a);
  };
  const answer = answers(JSON.parse(argv[0]) as EmbedderStart, say);
  let last: Promise<void> = Promise.resolve();
  process.on("message", (ask: Ask) => {
    last = last.then(async () => {
      try {
        say({ id: ask.id, vectors: await answer(ask) });
      } catch (err) {
        say({ id: ask.id, error: err instanceof Error ? err.message : String(err) });
      }
    });
  });
  return new Promise((resolve) => {
    process.on("disconnect", () => {
      resolve(0);
    });
  });
}
