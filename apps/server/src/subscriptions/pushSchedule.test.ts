import { randomUUID } from "node:crypto";
import { ApiErrorBody, Subscription } from "@uroboros/contract";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness, post, seededDefault } from "../../test/downloads.ts";
import { TestDb } from "../../test/testDb.ts";

/**
 * Push from YouTube, a way to check (docs/automation.md#checks): a YouTube channel's, where the
 * server has a public URL, with a backup check every so often; and Check now listing in full.
 */

let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let alice: SignedIn;
let profileId: string;

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
  alice = await signedIn(t.db, { username: "alice-push" });
  profileId = (await seededDefault(t.db)).id;
});
afterAll(async () => {
  await h.close();
  await t.close();
});
afterEach(() => {
  h.ctx.publicBaseUrl = null;
});

const base = "https://www.youtube.com/@BlenderOfficial";

/** A preview Alice is choosing from: a channel by default, as the probe leaves it. */
async function request(o: { kind?: "channel" | "playlist"; extractor?: string } = {}) {
  const row = await t.db
    .insertInto("download_requests")
    .values({
      user_id: alice.userId,
      url: base,
      profile_id: profileId,
      state: "choosing",
      kind: o.kind ?? "channel",
      title: "Blender",
      entries: JSON.stringify([
        { name: "Videos", url: `${base}/videos`, ticked: true, truncated: false, entries: [] },
      ]),
      source_extractor: o.extractor ?? "youtube",
      source_id: `UC${randomUUID().replaceAll("-", "").slice(0, 22)}`,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

async function subscribe(
  o: Parameters<typeof request>[0] = {},
  over: Record<string, unknown> = {},
) {
  return post(h.app(alice), "/api/subscriptions", {
    requestId: await request(o),
    feeds: ["Videos"],
    profileId,
    schedule: { kind: "interval", minutes: 360 },
    ...over,
  });
}

async function created(o: Parameters<typeof request>[0] = {}, over: Record<string, unknown> = {}) {
  const res = await subscribe(o, over);
  expect(res.status).toBe(201);
  return Subscription.parse(await res.json());
}

const patch = (id: string, json: unknown) =>
  h.app(alice).request(`/api/subscriptions/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(json),
  });

const PUSH = { kind: "websub", minutes: 1440 } as const;
const stored = (id: string) =>
  t.db
    .selectFrom("subscriptions")
    .select(["push", "interval_minutes", "next_check_at", "listed_at"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();

describe("push from YouTube", () => {
  it("checks a YouTube channel by push, with the backup check picked, where there is a public URL", async () => {
    h.ctx.publicBaseUrl = "https://uro.example.com";
    const sub = await created({}, { schedule: PUSH });
    expect(sub).toMatchObject({ schedule: PUSH, push: "confirming" });
    expect(sub.nextCheckAt).not.toBeNull();
    expect(await stored(sub.id)).toMatchObject({ push: true, interval_minutes: 1440 });
  });

  it("says it is confirming until the hub verifies it, then that it is active", async () => {
    h.ctx.publicBaseUrl = "https://uro.example.com";
    const sub = await created({}, { schedule: PUSH });
    const row = {
      channel_id: sub.sourceId,
      token: randomUUID(),
      secret: "s",
      callback: "https://uro.example.com/x",
    };
    await t.db.insertInto("websub_topics").values(row).execute();
    const get = async () =>
      Subscription.parse(await (await h.app(alice).request(`/api/subscriptions/${sub.id}`)).json());
    expect((await get()).push).toBe("confirming");
    await t.db
      .updateTable("websub_topics")
      .set({ lease_until: new Date(Date.now() + 86_400_000) })
      .execute();
    expect((await get()).push).toBe("active");
  });

  it("is refused for a playlist, another site, without a public URL, or with a backup under the minimum", async () => {
    const without = await subscribe({}, { schedule: PUSH });
    expect(without.status).toBe(400);
    expect(ApiErrorBody.parse(await without.json()).message).toMatch(/UROBOROS_PUBLIC_BASE_URL/);
    h.ctx.publicBaseUrl = "https://uro.example.com";
    const playlist = await subscribe(
      { kind: "playlist", extractor: "youtubetab" },
      { schedule: PUSH },
    );
    expect(playlist.status).toBe(400);
    expect(ApiErrorBody.parse(await playlist.json()).message).toBe(
      "Push from YouTube works for YouTube channels only",
    );
    expect((await subscribe({ extractor: "vimeo" }, { schedule: PUSH })).status).toBe(400);
    const often = await subscribe({}, { schedule: { kind: "websub", minutes: 5 } });
    expect(often.status).toBe(400);
  });

  it("switches with polling in an edit, and is null for any other schedule", async () => {
    h.ctx.publicBaseUrl = "https://uro.example.com";
    const sub = await created();
    expect(sub.push).toBeNull();
    const pushed = Subscription.parse(await (await patch(sub.id, { schedule: PUSH })).json());
    expect(pushed).toMatchObject({ schedule: PUSH, push: "confirming" });
    const every = { kind: "interval", minutes: 360 };
    const polled = Subscription.parse(await (await patch(sub.id, { schedule: every })).json());
    expect(polled).toMatchObject({ schedule: every, push: null });
    expect(await stored(sub.id)).toMatchObject({ push: false });
    h.ctx.publicBaseUrl = null;
    expect((await patch(sub.id, { schedule: PUSH })).status).toBe(400);
  });

  it("Check now lists in full, whatever YouTube's feed shows", async () => {
    const sub = await created();
    await t.db
      .updateTable("subscriptions")
      .set({ listed_at: new Date() })
      .where("id", "=", sub.id)
      .execute();
    const res = await h
      .app(alice)
      .request(`/api/subscriptions/${sub.id}/check`, { method: "POST" });
    expect(res.status).toBe(202);
    expect((await stored(sub.id)).listed_at).toBeNull();
  });
});
