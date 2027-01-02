import { type ChildProcess, fork } from "node:child_process";
import { setPriority } from "node:os";
import { fileURLToPath } from "node:url";
import type { SmartSearchModel } from "./models.ts";
import type { GridShape } from "./pixels.ts";
import type { Answer, Ask, EmbedderStart, Half } from "./protocol.ts";

/**
 * The replica's side of the model's processes (docs/smart-search.md "The model's processes"):
 * started when something is asked, one for words and one for pictures, and ended once nothing has
 * been for a while, which gives the model's memory back. One that crashes or runs out of memory
 * fails what it was asked and nothing else.
 */
export interface Embedder {
  /** The vector of some words; the same words are answered from memory. */
  words(words: string): Promise<Float32Array>;
  /** The vectors of the stills `which` of a grid, decoded to 8-bit RGB in `file`. */
  pictures(file: string, grid: GridShape, which: number[]): Promise<Float32Array[]>;
  /** Ends both processes; what they were still asked fails. */
  close(): Promise<void>;
}

export interface EmbedderOptions {
  model: SmartSearchModel;
  threads: number;
  gpu: boolean;
  /** The model's folder on this machine, with the files a half needs in it (`modelFiles.ts`). */
  folderOf: (half: Half, signal: AbortSignal) => Promise<string>;
  onGpuRefused?: (why: string) => void;
  /** The process's script; the server's own by default. */
  script?: string;
  /** Nothing asked for this long ends a process. */
  idleMs?: number;
  /** An answer that takes longer than this ends it too: opening the model is part of the first. */
  answerWithinMs?: number;
}

/** The next search after this long takes about a second more, as the model is opened again. */
const IDLE_MS = 600_000;
const ANSWER_WITHIN_MS = 180_000;
/** Words remembered: a page's next pages, and the palette's as letters come and go. */
const REMEMBERED = 200;
/** How long a process let go of has to end by itself. */
const END_WITHIN_MS = 2000;
/** Pictures wait behind everything else the machine does. */
const PICTURES_PRIORITY = 10;

/** Beside this file's bundle, or in the sources (`bin/`), whichever runs. */
const ownScript = (): string =>
  fileURLToPath(
    new URL(
      import.meta.url.endsWith(".ts") ? "../bin/embedder.ts" : "./embedder.mjs",
      import.meta.url,
    ),
  );

/** What a process is started with: nothing of the server's own settings, which hold its secrets. */
function plainEnv(): NodeJS.ProcessEnv {
  const kept = Object.entries(process.env).filter(
    ([name]) => !name.startsWith("UROBOROS_") && name !== "DATABASE_URL",
  );
  // ONNX Runtime reports its use to Microsoft unless told not to.
  return { ...Object.fromEntries(kept), ORT_DISABLE_TELEMETRY: "1" };
}

interface Waiting {
  resolve: (vectors: Float32Array[]) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

/** A process, and the questions it was asked and hasn't answered: its end fails those alone. */
interface Running {
  child: ChildProcess;
  waiting: Map<number, Waiting>;
  /** Lets go of it, so the next question starts another; nothing once another has been. */
  drop: () => void;
}

function settle(running: Running, id: number, how: (w: Waiting) => void): void {
  const w = running.waiting.get(id);
  if (w === undefined) return;
  running.waiting.delete(id);
  clearTimeout(w.timer);
  how(w);
}

type Question = { words: string } | { file: string; grid: GridShape; which: number[] };

/** One half's process, started again whenever there is none. */
class HalfProcess {
  readonly #o: EmbedderOptions;
  readonly #half: Half;
  #running: Promise<Running> | null = null;
  #idle: NodeJS.Timeout | undefined;
  #lastId = 0;
  #asking = 0;
  /** Cuts a start short: its files may be gigabytes on their way from the store. */
  readonly #closed = new AbortController();

  constructor(o: EmbedderOptions, half: Half) {
    this.#o = o;
    this.#half = half;
  }

  async ask(question: Question): Promise<Float32Array[]> {
    if (this.#closed.signal.aborted) throw new Error("the model's process is closed");
    clearTimeout(this.#idle);
    this.#asking++;
    try {
      return await this.#answer(await (this.#running ??= this.#start()), question);
    } finally {
      this.#asking--;
      this.#rest();
    }
  }

  #answer(running: Running, question: Question): Promise<Float32Array[]> {
    const id = ++this.#lastId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        settle(running, id, (w) => {
          w.reject(new Error("the model's process did not answer in time"));
        });
        // Stuck: what else waits on it fails as it ends, and the next question starts another.
        running.drop();
        running.child.kill("SIGKILL");
      }, this.#o.answerWithinMs ?? ANSWER_WITHIN_MS);
      running.waiting.set(id, { resolve, reject, timer });
      running.child.send({ id, ...question } satisfies Ask, (err) => {
        if (err === null) return;
        // It died, and its exit is still to come.
        running.drop();
        settle(running, id, (w) => {
          w.reject(new Error(`the model's process ended (${err.message})`));
        });
      });
    });
  }

  #start(): Promise<Running> {
    const drop = () => {
      if (this.#running === starting) this.#running = null;
    };
    const starting = (async () => {
      const folder = await this.#o.folderOf(this.#half, this.#closed.signal);
      this.#closed.signal.throwIfAborted();
      const start: EmbedderStart = {
        half: this.#half,
        model: this.#o.model,
        folder,
        threads: this.#o.threads,
        gpu: this.#half === "pictures" && this.#o.gpu,
      };
      const child = fork(this.#o.script ?? ownScript(), [JSON.stringify(start)], {
        env: plainEnv(),
        serialization: "advanced",
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      if (this.#half === "pictures" && child.pid !== undefined) lowerPriority(child.pid);
      const running: Running = { child, waiting: new Map(), drop };
      child.on("message", (a: Answer) => {
        if ("gpuRefused" in a) {
          this.#o.onGpuRefused?.(a.gpuRefused);
          return;
        }
        settle(running, a.id, (w) => {
          if ("error" in a) w.reject(new Error(a.error));
          else w.resolve(a.vectors);
        });
        // It may never have opened its model, or have lost it (a GPU gone): only another one can.
        if ("error" in a) {
          drop();
          child.kill("SIGKILL");
        }
      });
      const ended = (why: string) => {
        drop();
        for (const id of [...running.waiting.keys()])
          settle(running, id, (w) => {
            w.reject(new Error(`the model's process ended (${why})`));
          });
      };
      child.on("exit", (code, signal) => {
        ended(signal ?? `exit code ${String(code)}`);
      });
      child.on("error", (err) => {
        ended(err.message);
      });
      return running;
    })();
    // Without its files there is no process: the next question looks for them again.
    starting.catch(drop);
    return starting;
  }

  /** Ends the process once nothing has been asked for a while. */
  #rest(): void {
    if (this.#asking > 0 || this.#closed.signal.aborted) return;
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => {
      void this.#end();
    }, this.#o.idleMs ?? IDLE_MS);
    this.#idle.unref();
  }

  async #end(): Promise<void> {
    const running = await this.#running?.catch(() => null);
    this.#running = null;
    const child = running?.child;
    if (child === undefined || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((resolve) => child.once("exit", resolve));
    if (child.connected) child.disconnect();
    const timer = setTimeout(() => child.kill("SIGKILL"), END_WITHIN_MS);
    await gone;
    clearTimeout(timer);
  }

  async close(): Promise<void> {
    this.#closed.abort(new Error("the model's process is closed"));
    clearTimeout(this.#idle);
    await this.#end();
  }
}

/** Refused on some systems, where it stays as it is. */
function lowerPriority(pid: number): void {
  try {
    setPriority(pid, PICTURES_PRIORITY);
  } catch {
    // As it is.
  }
}

export function createEmbedder(o: EmbedderOptions): Embedder {
  const words = new HalfProcess(o, "words");
  const pictures = new HalfProcess(o, "pictures");
  const remembered = new Map<string, Float32Array>();
  return {
    async words(text) {
      const known = remembered.get(text);
      if (known !== undefined) return known;
      const [vector] = await words.ask({ words: text });
      if (vector === undefined) throw new Error("the model gave no vector");
      remembered.set(text, vector);
      const oldest = remembered.keys().next().value;
      if (remembered.size > REMEMBERED && oldest !== undefined) remembered.delete(oldest);
      return vector;
    },
    pictures: (file, grid, which) => pictures.ask({ file, grid, which }),
    async close() {
      await Promise.all([words.close(), pictures.close()]);
    },
  };
}
