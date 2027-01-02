import { describe, expect, it, vi } from "vitest";
import { openPictures, openWords, type Runtime } from "./engine.ts";
import { MODELS } from "./models.ts";

const model = { ...MODELS.base, side: 2, dimensions: 2 };

/** A runtime whose sessions answer with `answer`, and what it was asked. */
function fakeRuntime(answer: (provider: string, feeds: Record<string, FakeTensor>) => number[]) {
  const opened: { file: string; provider: string; threads: number }[] = [];
  const released: string[] = [];
  const runtime: Runtime = {
    Tensor: FakeTensor as unknown as Runtime["Tensor"],
    create: (file, options) => {
      const provider = options.executionProviders?.[0] as string;
      if (provider === "broken") throw new Error("no adapter");
      opened.push({ file, provider, threads: options.intraOpNumThreads ?? 0 });
      return Promise.resolve({
        run: (feeds: Record<string, FakeTensor>) =>
          Promise.resolve({ pooler_output: { data: Float32Array.from(answer(provider, feeds)) } }),
        release: () => {
          released.push(provider);
          return Promise.resolve();
        },
      } as never);
    },
  };
  return { runtime, opened, released };
}
class FakeTensor {
  readonly type: string;
  readonly data: ArrayLike<number | bigint>;
  readonly dims: number[];
  constructor(type: string, data: ArrayLike<number | bigint>, dims: number[]) {
    this.type = type;
    this.data = data;
    this.dims = dims;
  }
}

describe("openWords", () => {
  it("lower-cases, pads to the 64 the model was trained on, and answers a unit vector", async () => {
    const asked: FakeTensor[] = [];
    const { runtime } = fakeRuntime((_p, feeds) => {
      const ids = feeds["input_ids"];
      if (ids !== undefined) asked.push(ids);
      return [3, 4];
    });
    const encode = vi.fn(() => [7, 8, 1]);
    const words = await openWords({ runtime, model, folder: "/m", threads: 2, encode });
    expect([...(await words.read("A Dog"))]).toEqual([expect.closeTo(0.6), expect.closeTo(0.8)]);
    expect(encode).toHaveBeenCalledWith("a dog");
    expect(asked[0]?.dims).toEqual([1, 64]);
    expect(Array.from(asked[0]?.data ?? []).slice(0, 5)).toEqual([7n, 8n, 1n, 0n, 0n]);
  });

  it("keeps the end mark when the words are cut at 64", async () => {
    let last: number | bigint | undefined;
    const { runtime } = fakeRuntime((_p, feeds) => {
      last = feeds["input_ids"]?.data[63];
      return [1, 0];
    });
    const long = [...Array.from({ length: 90 }, () => 5), 1];
    const words = await openWords({
      runtime,
      model,
      folder: "/m",
      threads: 2,
      encode: () => long,
    });
    await words.read("many words");
    expect(last).toBe(1n);
  });
});

describe("openPictures", () => {
  const grid = { width: 2, height: 2, columns: 5 };
  const rgb = new Uint8Array(5 * 2 * 2 * 3);

  it("reads a few stills at a time, so the process can be stopped between", async () => {
    const batches: number[] = [];
    const { runtime, opened } = fakeRuntime((_p, feeds) => {
      const n = feeds["pixel_values"]?.dims[0] ?? 0;
      batches.push(n);
      return Array.from({ length: n * 2 }, (_, i) => (i % 2 === 0 ? 0 : 2));
    });
    const pictures = await openPictures({ runtime, model, folder: "/m", threads: 3, gpu: false });
    const which = [0, 1, 2, 3, 4, 0, 1];
    const vectors = await pictures.read(rgb, grid, which);
    expect(batches).toEqual([5, 2]);
    expect(vectors.map((v) => [...v])).toEqual(which.map(() => [0, 1]));
    expect(opened).toEqual([{ file: "/m/onnx/vision_model.onnx", provider: "cpu", threads: 3 }]);
  });

  it("uses the GPU only once it answers as it should", async () => {
    const good = [0.6, 0.8];
    const { runtime, opened } = fakeRuntime(() => good);
    const refused = vi.fn();
    const pictures = await openPictures({
      runtime,
      model,
      folder: "/m",
      threads: 2,
      gpu: true,
      known: good,
      onRefused: refused,
    });
    expect(opened.map((o) => o.provider)).toEqual(["webgpu"]);
    expect(refused).not.toHaveBeenCalled();
    expect(await pictures.read(rgb, grid, [0])).toHaveLength(1);
  });

  it("goes back to the CPU when the GPU answers wrong, saying so", async () => {
    // What WebGPU did with half-precision weights: no error, only other numbers.
    const { runtime, opened, released } = fakeRuntime((p) =>
      p === "webgpu" ? [1, 0] : [0.6, 0.8],
    );
    const refused = vi.fn();
    const pictures = await openPictures({
      runtime,
      model,
      folder: "/m",
      threads: 2,
      gpu: true,
      known: [0.6, 0.8],
      onRefused: refused,
    });
    expect(opened.map((o) => o.provider)).toEqual(["webgpu", "cpu"]);
    expect(released).toEqual(["webgpu"]);
    expect(refused).toHaveBeenCalledWith(expect.stringMatching(/wrong answer/));
    const [v] = await pictures.read(rgb, grid, [0]);
    expect([...(v ?? [])]).toEqual([expect.closeTo(0.6), expect.closeTo(0.8)]);
  });

  it("lets go of a GPU that fails at the known picture, and of the weights it holds", async () => {
    const { runtime, opened, released } = fakeRuntime((p) => {
      if (p === "webgpu") throw new Error("out of memory");
      return [0.6, 0.8];
    });
    const refused = vi.fn();
    const known = [0.6, 0.8];
    const gpu = { runtime, model, folder: "/m", threads: 2, gpu: true, known, onRefused: refused };
    await openPictures(gpu);
    expect(opened.map((o) => o.provider)).toEqual(["webgpu", "cpu"]);
    expect(released).toEqual(["webgpu"]);
    expect(refused).toHaveBeenCalledExactlyOnceWith("out of memory");
  });

  it("goes back to the CPU when there is no GPU to open", async () => {
    const { runtime, opened } = fakeRuntime(() => [0.6, 0.8]);
    const create = runtime.create.bind(runtime);
    runtime.create = (file, options) =>
      options.executionProviders?.[0] === "webgpu"
        ? Promise.reject(new Error("No supported adapters"))
        : create(file, options);
    const refused = vi.fn();
    await openPictures({
      runtime,
      model,
      folder: "/m",
      threads: 2,
      gpu: true,
      known: [0.6, 0.8],
      onRefused: refused,
    });
    expect(opened.map((o) => o.provider)).toEqual(["cpu"]);
    expect(refused).toHaveBeenCalledWith(expect.stringMatching(/No supported adapters/));
  });
});
