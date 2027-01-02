import { ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmbedder, type Embedder, type EmbedderOptions } from "./embedder.ts";

const script = fileURLToPath(new URL("../../test/fixtures/fakeEmbedder.mjs", import.meta.url));
let open: Embedder[] = [];

function embedder(over: Partial<EmbedderOptions> = {}): Embedder {
  const made = createEmbedder({
    model: "base",
    threads: 2,
    gpu: false,
    folderOf: () => Promise.resolve("/models"),
    script,
    ...over,
  });
  open.push(made);
  return made;
}
afterEach(async () => {
  await Promise.all(open.map((e) => e.close()));
  open = [];
});

const pidOf = async (e: Embedder, words = "a dog") => (await e.words(words))[1];

describe("createEmbedder", () => {
  it("starts a process at the first question and keeps it for the next", async () => {
    const e = embedder();
    const [length, pid] = await e.words("a dog");
    expect(length).toBe(5);
    expect(pid).toBeGreaterThan(0);
    expect(await pidOf(e, "a cat")).toBe(pid);
  });

  it("answers the same words again without asking", async () => {
    const e = embedder();
    const first = await e.words("a dog");
    expect(await e.words("a dog")).toBe(first);
  });

  it("reads pictures in another process, so a search never waits for them", async () => {
    const e = embedder();
    const [still] = await e.pictures("/grid.rgb", { width: 2, height: 2, columns: 5 }, [0, 1]);
    expect(still?.[0]).toBe("pictures:2".length);
    expect(still?.[1]).not.toBe(await pidOf(e));
  });

  it("fails what was asked of a process that dies, and starts another for the next", async () => {
    const e = embedder();
    const pid = await pidOf(e);
    await Promise.all([
      expect(e.words("crash")).rejects.toThrow(/ended.*7/),
      expect(e.words("after it")).rejects.toThrow(/ended/),
    ]);
    const next = await pidOf(e, "a bird");
    expect(next).not.toBe(pid);
  });

  it("says the same of one it finds dead only as it asks, and starts another", async () => {
    const e = embedder();
    const pid = (await pidOf(e)) ?? 0;
    process.kill(pid, "SIGKILL");
    // Gone, before this process can have heard of it.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    await expect(e.words("a cat")).rejects.toThrow(/ended/);
    expect(await pidOf(e, "a bird")).not.toBe(pid);
  });

  it("passes on what the process says went wrong, and doesn't remember it", async () => {
    const e = embedder();
    await expect(e.words("fail")).rejects.toThrow("the model gave no vectors");
    await expect(e.words("fail")).rejects.toThrow("the model gave no vectors");
  });

  it("starts afresh after an error: a model that failed to open, or lost its GPU, stays broken", async () => {
    const e = embedder();
    const pid = await pidOf(e);
    await expect(e.words("fail")).rejects.toThrow("the model gave no vectors");
    expect(await pidOf(e, "a bird")).not.toBe(pid);
    await vi.waitFor(() => {
      expect(() => process.kill(pid ?? 0, 0)).toThrow();
    });
  });

  it("keeps a stuck process's replacement when the old one's next question gives up too", async () => {
    const e = embedder({ answerWithinMs: 1000 });
    const old = (await pidOf(e)) ?? 0;
    // Its end comes late, as on a busy machine: both of its questions give up before it.
    const kill = vi.spyOn(ChildProcess.prototype, "kill").mockReturnValue(true);
    const first = expect(e.words("hang")).rejects.toThrow(/did not answer/);
    await new Promise((r) => setTimeout(r, 200));
    const second = expect(e.words("hang")).rejects.toThrow(/did not answer/);
    await first;
    const next = await pidOf(e, "a bird");
    await second;
    expect(await pidOf(e, "a fish")).toBe(next);
    kill.mockRestore();
    process.kill(old, "SIGKILL");
  });

  it("gives up on a process that never answers, and ends it", async () => {
    const e = embedder({ answerWithinMs: 150 });
    const pid = await pidOf(e);
    await expect(e.words("hang")).rejects.toThrow(/did not answer/);
    expect(await pidOf(e, "a bird")).not.toBe(pid);
  });

  it("ends a process nobody asks for a while, which frees the model's memory", async () => {
    const e = embedder({ idleMs: 60 });
    const pid = await pidOf(e);
    await vi.waitFor(() => {
      expect(() => process.kill(pid ?? 0, 0)).toThrow();
    });
    expect(await pidOf(e, "a bird")).not.toBe(pid);
  });

  it("keeps the server's secrets from the process", async () => {
    vi.stubEnv("UROBOROS_SECRETS_KEY", "never");
    vi.stubEnv("DATABASE_URL", "postgres://never");
    expect((await embedder().words("secrets"))[0]).toBe(0);
    vi.unstubAllEnvs();
  });

  it("says once when the GPU was refused", async () => {
    const onGpuRefused = vi.fn();
    const e = embedder({ gpu: true, onGpuRefused });
    await e.pictures("/grid.rgb", { width: 2, height: 2, columns: 5 }, [0]);
    expect(onGpuRefused).toHaveBeenCalledExactlyOnceWith("no adapter");
    // The words' half never uses it.
    await e.words("a dog");
    expect(onGpuRefused).toHaveBeenCalledOnce();
  });

  it("fails a question when the model's files can't be had, and asks for them again", async () => {
    const folderOf = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("not here yet"))
      .mockResolvedValue("/models");
    const e = embedder({ folderOf });
    await expect(e.words("a dog")).rejects.toThrow("not here yet");
    expect((await e.words("a dog"))[0]).toBe(5);
  });

  it("closes at once while the model is still on its way to this machine", async () => {
    const folderOf = (_half: string, signal: AbortSignal) =>
      new Promise<string>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(new Error("cut"));
        });
      });
    const e = embedder({ folderOf });
    const asked = expect(e.words("a dog")).rejects.toThrow("cut");
    await e.close();
    await asked;
  });

  it("starts nothing more once closed", async () => {
    const e = embedder();
    await e.words("a dog");
    await e.close();
    await expect(e.words("a cat")).rejects.toThrow(/closed/);
  });
});
