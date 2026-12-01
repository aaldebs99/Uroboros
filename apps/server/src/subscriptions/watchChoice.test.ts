import { randomUUID } from "node:crypto";
import { ApiErrorBody, Subscription } from "@uroboros/contract";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { downloadHarness, post, seededDefault } from "../../test/downloads.ts";
import { TestDb } from "../../test/testDb.ts";

/**
 * A subscription's watch choice (docs/automation.md#watching-for-new-videos): push from YouTube
 * for a channel, where the server has a public URL, or YouTube's feed.
 */

let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let alice: SignedIn;
let profileId: string;

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
  alice = await signedIn(t.db, { username: "alice-watch" });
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

describe("watching for new videos", () => {
  it("is by YouTube's feed by default, and by push for a channel once there is a public URL", async () => {
    expect(await created()).toMatchObject({ watch: "feed", watching: "feed" });
    h.ctx.publicBaseUrl = "https://uro.example.com";
    expect(await created()).toMatchObject({ watch: "push", watching: "feed" });
    expect(await created({ kind: "playlist", extractor: "youtubetab" })).toMatchObject({
      watch: "feed",
    });
  });

  it("says push is confirming until the hub verifies it, then that it pushes", async () => {
    h.ctx.publicBaseUrl = "https://uro.example.com";
    const sub = await created({}, { watch: "push" });
    const row = {
      channel_id: sub.sourceId,
      token: randomUUID(),
      secret: "s",
      callback: "https://uro.example.com/x",
    };
    await t.db.insertInto("websub_topics").values(row).execute();
    const get = async () =>
      Subscription.parse(await (await h.app(alice).request(`/api/subscriptions/${sub.id}`)).json());
    expect((await get()).watching).toBe("confirming");
    await t.db
      .updateTable("websub_topics")
      .set({ lease_until: new Date(Date.now() + 86_400_000) })
      .execute();
    expect((await get()).watching).toBe("push");
  });

  it("refuses push for a playlist, another site, or without a public URL", async () => {
    const without = await subscribe({}, { watch: "push" });
    expect(without.status).toBe(400);
    expect(ApiErrorBody.parse(await without.json()).message).toMatch(/UROBOROS_PUBLIC_BASE_URL/);
    h.ctx.publicBaseUrl = "https://uro.example.com";
    const playlist = await subscribe(
      { kind: "playlist", extractor: "youtubetab" },
      { watch: "push" },
    );
    expect(playlist.status).toBe(400);
    expect(ApiErrorBody.parse(await playlist.json()).message).toBe(
      "Push works for YouTube channels only",
    );
    expect((await subscribe({ extractor: "vimeo" }, { watch: "push" })).status).toBe(400);
  });

  it("switches between push and the feed in an edit", async () => {
    h.ctx.publicBaseUrl = "https://uro.example.com";
    const sub = await created({}, { watch: "feed" });
    const res = await patch(sub.id, { watch: "push" });
    expect(res.status).toBe(200);
    expect(Subscription.parse(await res.json()).watch).toBe("push");
    h.ctx.publicBaseUrl = null;
    expect((await patch(sub.id, { watch: "push" })).status).toBe(400);
    expect(Subscription.parse(await (await patch(sub.id, { watch: "feed" })).json()).watch).toBe(
      "feed",
    );
  });

  it("is none for another site, a Manual schedule, or a paused subscription", async () => {
    expect((await created({ extractor: "vimeo" })).watching).toBe("none");
    expect((await created({}, { schedule: { kind: "manual" } })).watching).toBe("none");
    const sub = await created();
    const paused = Subscription.parse(await (await patch(sub.id, { enabled: false })).json());
    expect(paused.watching).toBe("none");
  });
});
