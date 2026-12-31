import { DownloadRequest } from "@uroboros/contract";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness, seededDefault } from "../../test/downloads.ts";
import { TestDb } from "../../test/testDb.ts";

let testDb: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let n = 0;

beforeAll(async () => {
  testDb = await TestDb.create();
  h = await downloadHarness(testDb.db);
});
afterAll(async () => {
  await testDb.close();
});

const person = () => signedIn(testDb.db, { username: `sl${String(++n)}` });
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms);

async function link(u: SignedIn, row: Record<string, unknown> = {}): Promise<string> {
  const p = await seededDefault(testDb.db);
  const made = await testDb.db
    .insertInto("download_requests")
    .values({
      user_id: u.userId,
      url: `https://www.youtube.com/watch?v=${String(++n)}`,
      profile_id: p.id,
      intent: "download",
      state: "failed",
      error_kind: "private",
      ...row,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return made.id;
}
const listed = async (u: SignedIn) => {
  const res = await h.app(u).request("/api/downloads/links");
  expect(res.status).toBe(200);
  return z.array(DownloadRequest).parse(await res.json());
};
const remove = (u: SignedIn, id: string) =>
  h.app(u).request(`/api/downloads/requests/${id}`, { method: "DELETE" });

describe("pasted links that never became a download", () => {
  it("are listed while they have failed, wait out a rate limit, or are tried with cookies", async () => {
    const [u, other] = [await person(), await person()];
    const failed = await link(u, { created_at: ago(3 * HOUR) });
    const waits = await link(u, {
      state: "probing",
      error_kind: "rate_limited",
      retry_at: new Date(Date.now() + HOUR),
      created_at: ago(2 * HOUR),
    });
    const trying = await link(u, {
      state: "probing",
      error_kind: null,
      cookies_ok_at: new Date(),
      created_at: ago(HOUR),
    });
    // None of these: looked at for the first time, queued, to subscribe to, a search, another's.
    await link(u, { state: "probing", error_kind: null });
    await link(u, { state: "queued", error_kind: null });
    await link(u, { intent: "subscribe" });
    await link(u, { intent: "search" });
    await link(other);
    expect((await listed(u)).map((r) => r.id)).toEqual([trying, waits, failed]);
  });

  // But for one a toast still asks about (siteCookies/offers.test.ts).
  it("go after a day", async () => {
    const u = await person();
    await link(u, { created_at: ago(25 * HOUR) });
    const today = await link(u, { created_at: ago(23 * HOUR) });
    expect((await listed(u)).map((r) => r.id)).toEqual([today]);
  });

  it("can be removed once failed, by the person who pasted them", async () => {
    const [u, other] = [await person(), await person()];
    const id = await link(u);
    expect((await remove(other, id)).status).toBe(404);
    expect((await remove(u, id)).status).toBe(204);
    expect(await listed(u)).toEqual([]);
  });
});
