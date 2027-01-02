import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore, type MediaStore } from "../storage/index.ts";
import { fetchModel, filesOf, localFolder, modelKey, modelStored } from "./modelFiles.ts";
import { MODELS, type ModelSpec } from "./models.ts";

const CONTENT: Record<string, string> = {
  "onnx/pictures.onnx": "reads pictures",
  "onnx/words.onnx": "reads words",
  "onnx/words.onnx_data": "the words' weights",
  "tokenizer.json": "{}",
};
const model: ModelSpec = {
  ...MODELS.base,
  id: "tiny",
  repository: "someone/tiny",
  revision: "a".repeat(40),
  pictures: "onnx/pictures.onnx",
  text: "onnx/words.onnx",
  files: Object.entries(CONTENT).map(([path, text]) => ({
    path,
    bytes: Buffer.byteLength(text),
    sha256: createHash("sha256").update(text).digest("hex"),
  })),
};

let dir: string;
let store: MediaStore;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "uroboros-model-"));
  store = createStore({ kind: "filesystem", root: join(dir, "store") });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A site that serves `content` at the model's revision. */
const site = (content: Record<string, string> = CONTENT) =>
  vi.fn((url: string) => {
    const path = url.split(`/resolve/${model.revision}/`)[1] ?? "";
    const text = content[path];
    return Promise.resolve(
      text === undefined ? new Response("no such file", { status: 404 }) : new Response(text),
    );
  });
const fetched = (fetch: ReturnType<typeof site>) => fetch.mock.calls.map(([url]) => url);

describe("fetchModel", () => {
  it("keeps every file in the store, read at its pinned revision", async () => {
    expect(await modelStored(store, model)).toBe(false);
    const fetch = site();
    await fetchModel({ store, model, dir, fetch });
    expect(await modelStored(store, model)).toBe(true);
    expect(fetched(fetch)).toContain(
      `https://huggingface.co/someone/tiny/resolve/${"a".repeat(40)}/onnx/words.onnx_data`,
    );
    const kept = store.localPath(modelKey(model, "onnx/words.onnx"));
    expect(await readFile(kept ?? "", "utf8")).toBe("reads words");
  });

  it("fetches only what the store lacks, after a fetch cut short", async () => {
    await fetchModel({ store, model, dir, fetch: site() });
    await store.delete(modelKey(model, "tokenizer.json"));
    const fetch = site();
    await fetchModel({ store, model, dir, fetch });
    expect(fetched(fetch)).toHaveLength(1);
  });

  it("refuses a file that isn't the one pinned, and keeps none of it", async () => {
    const fetch = site({ ...CONTENT, "onnx/words.onnx": "reads wordz" });
    await expect(fetchModel({ store, model, dir, fetch })).rejects.toThrow(
      /onnx\/words\.onnx is not the file it should be/,
    );
    expect(await store.stat(modelKey(model, "onnx/words.onnx"))).toBeNull();
    expect(await modelStored(store, model)).toBe(false);
  });

  it("says what the site answered when it has no such file", async () => {
    await expect(fetchModel({ store, model, dir, fetch: site({}) })).rejects.toThrow(/404/);
  });
});

describe("localFolder", () => {
  const local = () => join(dir, "local");

  it("brings the files a half needs to this machine, once", async () => {
    await fetchModel({ store, model, dir, fetch: site() });
    const open = vi.spyOn(store, "open");
    const folder = await localFolder({ store, model, root: local() }, "pictures");
    expect(await readFile(join(folder, "onnx/pictures.onnx"), "utf8")).toBe("reads pictures");
    expect(open.mock.calls.map(([key]) => key)).toEqual([modelKey(model, "onnx/pictures.onnx")]);
    await localFolder({ store, model, root: local() }, "pictures");
    expect(open).toHaveBeenCalledOnce();
    const words = await localFolder({ store, model, root: local() }, "words");
    expect(words).toBe(folder);
    expect(await readFile(join(words, "onnx/words.onnx_data"), "utf8")).toBe("the words' weights");
  });

  it("refuses a stored file that was changed, and takes it out of the store", async () => {
    await fetchModel({ store, model, dir, fetch: site() });
    const key = modelKey(model, "onnx/pictures.onnx");
    await writeFile(store.localPath(key) ?? "", "reads pictureZ");
    await expect(localFolder({ store, model, root: local() }, "pictures")).rejects.toThrow(
      /is not the file it should be/,
    );
    // So the next fetch brings it again.
    expect(await store.stat(key)).toBeNull();
  });

  it("stops when told to, leaving nothing half written", async () => {
    await fetchModel({ store, model, dir, fetch: site() });
    const cut = new AbortController();
    vi.spyOn(store, "open").mockResolvedValue({
      // The first bytes, and never the rest.
      body: new ReadableStream({
        start: (c) => {
          c.enqueue(Buffer.from("reads"));
        },
      }),
      size: 14,
    } as Awaited<ReturnType<MediaStore["open"]>>);
    const copying = localFolder({ store, model, root: local(), signal: cut.signal }, "pictures");
    setTimeout(() => {
      cut.abort(new Error("closing"));
    }, 20);
    await expect(copying).rejects.toThrow();
    const left = await readdir(local(), { recursive: true, withFileTypes: true });
    expect(left.filter((f) => f.isFile())).toEqual([]);
  }, 3000);

  it("says so while the store has no model yet", async () => {
    await expect(localFolder({ store, model, root: local() }, "words")).rejects.toThrow(
      /not fetched yet/,
    );
  });
});

describe("filesOf", () => {
  it("splits every file of the real models between the halves", () => {
    for (const spec of Object.values(MODELS)) {
      const [words, pictures] = [filesOf(spec, "words"), filesOf(spec, "pictures")];
      expect(pictures.map((f) => f.path)).toEqual([spec.pictures]);
      expect([...words, ...pictures]).toHaveLength(spec.files.length);
    }
  });
});
