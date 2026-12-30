import { NOTICE_TOPICS, NotificationPrefs, PUSH_TOPICS, TOAST_TOPICS } from "@uroboros/contract";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import { getPrefs, turnedOffAmong } from "./prefs.ts";

const logger = pino({ level: "silent" });
let t: TestDb;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
});
afterAll(async () => {
  await t.close();
});

const app = (u: SignedIn) =>
  asUser(createApp({ db: t.db, version: "t", logger }, { webDist: null }), u);
/** A person of each test's own, so no test sees another's choices. */
const person = () => signedIn(t.db, { username: `prefs${String(++n)}` });
const yes = (topics: readonly string[]) => Object.fromEntries(topics.map((k) => [k, true]));
const ALL = NotificationPrefs.parse({
  bell: yes(NOTICE_TOPICS),
  push: yes(PUSH_TOPICS),
  toast: yes(TOAST_TOPICS),
});

const patch = (u: SignedIn, body: unknown) =>
  app(u).request("/api/me/notifications", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("which notifications a person wants", () => {
  it("defaults to all of them, in the bell and on their devices", async () => {
    const alice = await person();
    const res = await app(alice).request("/api/me/notifications");
    expect(res.status).toBe(200);
    expect(NotificationPrefs.parse(await res.json())).toEqual(ALL);
  });

  it("saves the bell's choices, the devices' and the toasts' apart", async () => {
    const alice = await person();
    const chosen = {
      bell: { ...ALL.bell, finished: false, rate_limits: false },
      push: { ...ALL.push, finished: true, live: false },
      toast: { large_downloads: false, cookies: true },
    };
    const res = await patch(alice, chosen);
    expect(res.status).toBe(200);
    expect(NotificationPrefs.parse(await res.json())).toEqual(chosen);
    expect(await getPrefs(t.db, alice.userId)).toEqual(chosen);
    // And back on.
    await patch(alice, ALL);
    expect(await getPrefs(t.db, alice.userId)).toEqual(ALL);
  });

  it("changes only what it is told, whatever another device chose meanwhile", async () => {
    const alice = await person();
    await patch(alice, { push: { finished: false } });
    // A page that never heard of that turns something else off, and on.
    const res = await patch(alice, { bell: { live: false }, push: { groups: false } });
    expect(NotificationPrefs.parse(await res.json())).toEqual({
      ...ALL,
      bell: { ...ALL.bell, live: false },
      push: { ...ALL.push, finished: false, groups: false },
    });
    // And at the same moment, on a person's first choice too.
    const bob = await person();
    await Promise.all(NOTICE_TOPICS.map(async (topic) => patch(bob, { bell: { [topic]: false } })));
    expect(Object.values((await getPrefs(t.db, bob.userId)).bell)).not.toContain(true);
  });

  it("refuses a push for rate limits' sake as nothing, and a choice that is no yes or no", async () => {
    const alice = await person();
    await patch(alice, { push: { rate_limits: false } });
    expect(await getPrefs(t.db, alice.userId)).toEqual(ALL);
    expect((await patch(alice, { bell: { finished: "no" } })).status).toBe(400);
  });

  it("keeps the release before's switches in step, for a rollback", async () => {
    const alice = await person();
    const old = () =>
      t.db
        .selectFrom("notification_prefs")
        .select(["downloads", "shares", "groups"])
        .where("user_id", "=", alice.userId)
        .executeTakeFirst();
    // Its Downloads switch covers five kinds: on while any of them is pushed.
    await patch(alice, { ...ALL, push: { ...ALL.push, finished: false, shares: false } });
    expect(await old()).toEqual({ downloads: true, shares: false, groups: true });
    await patch(alice, {
      ...ALL,
      push: {
        ...ALL.push,
        finished: false,
        failed: false,
        copies: false,
        large_downloads: false,
        recordings: false,
      },
    });
    expect(await old()).toEqual({ downloads: false, shares: true, groups: true });
  });

  it("says who among several turned a kind off, in one place alone", async () => {
    const [alice, bob, carol] = [await person(), await person(), await person()];
    await patch(alice, { ...ALL, bell: { ...ALL.bell, rate_limits: false } });
    await patch(bob, { ...ALL, toast: { large_downloads: false } });
    const all = [alice.userId, bob.userId, carol.userId];
    const off = (where: "bell" | "toast", topic: "rate_limits" | "large_downloads") =>
      turnedOffAmong(t.db, where, all, topic);
    expect(await off("bell", "rate_limits")).toEqual(new Set([alice.userId]));
    expect(await off("toast", "large_downloads")).toEqual(new Set([bob.userId]));
    expect(await off("bell", "large_downloads")).toEqual(new Set());
    expect(await turnedOffAmong(t.db, "bell", [], "rate_limits")).toEqual(new Set());
  });
});
