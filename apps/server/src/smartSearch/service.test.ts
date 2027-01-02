import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { seedEntry } from "../../test/library.ts";
import { at, smartSearchOn, TINY_MODEL } from "../../test/smartSearch.ts";
import { TestDb } from "../../test/testDb.ts";
import { createStore } from "../storage/index.ts";
import { offStatus } from "./service.ts";
import { storeVectors } from "./vectors.ts";

let dir: string;
const open: TestDb[] = [];
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "uroboros-smart-"));
});
afterAll(async () => {
  await Promise.all(open.map((t) => t.close()));
  await rm(dir, { recursive: true, force: true });
});
let n = 0;
async function setup(vectors: boolean, options: Parameters<typeof smartSearchOn>[2] = {}) {
  const t = await (vectors ? TestDb.createWithVectors() : TestDb.create());
  open.push(t);
  const store = createStore({ kind: "filesystem", root: join(dir, String(++n)) });
  return { db: t.db, store, ...(await smartSearchOn(t.db, store, options)) };
}

describe("smart search's state", () => {
  it("waits for the extension, then for its model, then is on", async () => {
    const without = await setup(false);
    expect(await without.smart.state()).toBe("no_extension");
    expect(await without.smart.status()).toMatchObject({
      state: "no_extension",
      model: "base",
      extension: { installed: null, offered: null },
    });
    expect(await (await setup(true, { fetched: false })).smart.state()).toBe("fetching_model");
    expect(await (await setup(true)).smart.state()).toBe("on");
  });

  it("counts the videos read so far by its own model, of those with stills", async () => {
    const { db, smart } = await setup(true);
    await smart.state();
    const { userId } = await signedIn(db, { username: "counted" });
    for (const [i, model] of [TINY_MODEL.id, "another", null].entries()) {
      const { mediaId } = await seedEntry(db, userId, { title: `V${String(i)}` });
      await db
        .insertInto("scrub_previews")
        .values({
          media_id: mediaId,
          every_seconds: 1,
          frames: 1,
          width: 2,
          height: 2,
          sheets: 1,
          bytes: 1,
        })
        .execute();
      if (model !== null)
        await storeVectors(db, mediaId, model, [{ still: 0, atS: 0, vector: at(0) }]);
    }
    expect(await smart.status()).toMatchObject({
      state: "on",
      extension: { installed: "1.0.0", offered: "1.0.0" },
      videosRead: 1,
      videosWithStills: 3,
    });
  });

  it("says it is off, and still whether the extension is there to turn it on with", async () => {
    const { db } = await setup(true);
    expect(await offStatus(db)).toMatchObject({
      state: "off",
      model: null,
      extension: { installed: null, offered: "1.0.0" },
    });
  });
});

describe("lookFor", () => {
  it("asks the model for the words as they were typed", async () => {
    const { smart, embedder } = await setup(true);
    const query = await smart.lookFor("  a dog on a beach ");
    expect(query?.model.id).toBe("tiny");
    expect([...(query?.vector ?? [])]).toEqual([1, 0]);
    expect(embedder.words).toHaveBeenCalledWith("a dog on a beach");
  });

  it("leaves a quoted phrase, and everything until it is on, to the words alone", async () => {
    const on = await setup(true);
    expect(await on.smart.lookFor('"a dog"')).toBeNull();
    expect(on.embedder.words).not.toHaveBeenCalled();
    const off = await setup(true, { fetched: false });
    expect(await off.smart.lookFor("a dog")).toBeNull();
  });

  it("never fails or holds up a search: a broken or slow model is done without", async () => {
    const { smart, embedder } = await setup(true, { lookWithinMs: 30 });
    await smart.state();
    embedder.words.mockRejectedValueOnce(new Error("the model's process ended"));
    expect(await smart.lookFor("a dog")).toBeNull();
    embedder.words.mockReturnValueOnce(new Promise(() => undefined));
    expect(await smart.lookFor("a cat")).toBeNull();
    expect(await smart.lookFor("a bird")).not.toBeNull();
  });

  it("does without a storage that doesn't answer, too", async () => {
    const { smart, store } = await setup(true, { lookWithinMs: 30 });
    vi.spyOn(store, "stat").mockReturnValue(new Promise(() => undefined));
    expect(await smart.lookFor("a dog")).toBeNull();
  });
});
