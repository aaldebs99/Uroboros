import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LibraryPageEntry, SearchIn } from "@uroboros/contract";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { seedEntry } from "../../test/library.ts";
import { at, smartSearchOn, TINY_MODEL } from "../../test/smartSearch.ts";
import { TestDb } from "../../test/testDb.ts";
import type { SmartSearch } from "../smartSearch/service.ts";
import { storeVectors } from "../smartSearch/vectors.ts";
import { createStore } from "../storage/index.ts";
import { listLibraryPage } from "./query.ts";

/** Searches that look in the pictures too (docs/smart-search.md "Ranking"). */

let t: TestDb;
let dir: string;
let smart: SmartSearch;
let alice: SignedIn;
let bob: SignedIn;
const ids: Record<string, string> = {};

/** A video with a still every 4 s, each `degrees` away from what every search looks for. */
async function video(who: SignedIn, title: string, minute: number, stills: number[], extra = {}) {
  const e = await seedEntry(t.db, who.userId, {
    title,
    media: extra,
    addedAt: new Date(Date.UTC(2026, 0, 1, 0, minute)),
  });
  ids[title] = e.entryId;
  await storeVectors(
    t.db,
    e.mediaId,
    TINY_MODEL.id,
    stills.map((degrees, still) => ({ still, atS: still * 4, vector: at(degrees) })),
  );
  return e;
}

beforeAll(async () => {
  t = await TestDb.createWithVectors();
  dir = await mkdtemp(join(tmpdir(), "uroboros-pictures-"));
  ({ smart } = await smartSearchOn(t.db, createStore({ kind: "filesystem", root: dir })));
  await smart.state();
  alice = await signedIn(t.db, { username: "picalice" });
  bob = await signedIn(t.db, { username: "picbob" });
  // The model's closeness runs from 0.5 (60 degrees) to 0.9 (26).
  await video(alice, "Beach day", 1, [90, 80, 5, 30]);
  await video(alice, "Distant shore", 2, [90, 55]);
  await video(alice, "Spreadsheets", 3, [90, 75]);
  await video(alice, "Dog training", 4, [90], { description: "No dog was harmed" });
  await video(alice, "My dog at the beach", 5, [20]);
  await video(bob, "Bob's beach", 6, [0]);
});
afterAll(async () => {
  await t.close();
  await rm(dir, { recursive: true, force: true });
});

const search = async (q: string, within?: SearchIn, who = alice): Promise<LibraryPageEntry[]> =>
  (
    await listLibraryPage(
      t.db,
      who.userId,
      { q, in: within },
      { lookFor: (words) => smart.lookFor(words) },
    )
  ).entries;
const titles = (entries: LibraryPageEntry[]) => entries.map((e) => e.title);

describe("a search that looks in the pictures", () => {
  it("finds what is shown, the clearest first, and nothing too far from the words", async () => {
    expect(titles(await search("surfing"))).toEqual([
      // Two as clear as it gets: the newer first.
      "My dog at the beach",
      "Beach day",
      "Distant shore",
    ]);
  });

  it("adds a picture to what the words found, a title still first", async () => {
    expect(titles(await search("dog"))).toEqual([
      // In its title and shown; then its title and description; then only shown.
      "My dog at the beach",
      "Dog training",
      "Beach day",
      "Distant shore",
    ]);
  });

  it("says which still it was, and when", async () => {
    const day = (await search("surfing")).find((e) => e.title === "Beach day");
    expect(day?.matches).toEqual([
      {
        in: "picture",
        snippet: [],
        start: 8,
        still: { gridUrl: `/api/library/${String(ids["Beach day"])}/scrub/0`, at: 2 },
      },
    ]);
    // What an older page reads knows nothing of pictures.
    expect(day?.match).toBeNull();
  });

  it("lists a picture among a video's other places by how much it counts", async () => {
    const mine = (await search("dog")).find((e) => e.title === "My dog at the beach");
    expect(mine?.matches?.map((m) => m.in)).toEqual(["title", "picture"]);
  });

  it("opens at the picture though its title holds some of the words its description needed", async () => {
    await video(bob, "Lighthouse", 7, [90, 10], { description: "seen from a boat" });
    const [found] = await search("lighthouse boat", undefined, bob);
    expect(found?.title).toBe("Lighthouse");
    expect(found?.matches?.map((m) => m.in)).toEqual(["picture", "title", "description"]);
    expect(found?.matches?.[0]?.start).toBe(4);
  });

  it("looks only in the pictures when asked, or not at all", async () => {
    expect(titles(await search("dog", "picture"))).toEqual([
      "My dog at the beach",
      "Beach day",
      "Distant shore",
    ]);
    expect(titles(await search("dog", "title"))).toEqual(["My dog at the beach", "Dog training"]);
  });

  it("leaves a quoted phrase to the words", async () => {
    expect(titles(await search('"dog"'))).toEqual(["Dog training", "My dog at the beach"]);
    expect(await search('"dog"', "picture")).toEqual([]);
  });

  it("finds only the caller's own videos", async () => {
    expect(titles(await search("surfing", undefined, bob))).not.toContain("Beach day");
    expect(titles(await search("surfing"))).not.toContain("Bob's beach");
  });

  it("pages through both kinds of match without gaps or repeats", async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listLibraryPage(
        t.db,
        alice.userId,
        { q: "dog", limit: 1, cursor },
        { lookFor: (words) => smart.lookFor(words) },
      );
      seen.push(...titles(page.entries));
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    expect(seen).toEqual(titles(await search("dog")));
  });

  it("goes by the words alone without smart search", async () => {
    const { entries } = await listLibraryPage(t.db, alice.userId, { q: "dog" });
    // Its title and its description, before the newer one found by its title alone.
    expect(titles(entries)).toEqual(["Dog training", "My dog at the beach"]);
    const none = await listLibraryPage(t.db, alice.userId, { q: "dog", in: "picture" });
    expect(none.entries).toEqual([]);
  });

  it("reads another model's vectors never", async () => {
    const { mediaId } = await seedEntry(t.db, bob.userId, { title: "Old eyes" });
    await storeVectors(t.db, mediaId, "another", [{ still: 0, atS: 0, vector: at(0) }]);
    expect(titles(await search("surfing", undefined, bob))).not.toContain("Old eyes");
  });
});
