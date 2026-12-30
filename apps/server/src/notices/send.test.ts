import { NOTICE_TOPICS, PUSH_TOPICS, type NoticeKind, type PushTopic } from "@uroboros/contract";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn } from "../../test/auth.ts";
import { nextMessage, testBus } from "../../test/bus.ts";
import { downloadHarness } from "../../test/downloads.ts";
import { queuedData } from "../../test/jobs.ts";
import { listedNotices, turnOff } from "../../test/notices.ts";
import { TestDb } from "../../test/testDb.ts";
import type { PgBus } from "../db/notifications.ts";
import type { NotifyJob } from "../downloads/queues.ts";
import { sendNotice, withdrawNotice } from "./send.ts";

let t: TestDb;
let h: Awaited<ReturnType<typeof downloadHarness>>;
let bus: PgBus;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  h = await downloadHarness(t.db);
  bus = testBus(t);
  await bus.ready;
});
afterAll(async () => {
  await bus.close();
  await h.close();
  await t.close();
});

const deps = () => ({ db: t.db, notify: h.queues.notify });
const user = async () => (await signedIn(t.db, { username: `sn${String(++n)}` })).userId;
const message = { title: "Ready: Big Buck Bunny", path: "/library/x", tag: "request-1" };

async function pushed(userId: string) {
  return (await queuedData<NotifyJob>(t.db, "notify")).filter((j) => j.userId === userId);
}

describe("sendNotice", () => {
  it("files the notice, nudges open tabs, and pushes it", async () => {
    const userId = await user();
    const nudge = nextMessage(bus, "uroboros_downloads");
    await sendNotice(deps(), { userId, topic: "finished", message, urgency: "normal" });
    expect(JSON.parse(await nudge)).toEqual({ kind: "notice", userId });
    expect(await listedNotices(t.db, userId)).toMatchObject([
      { kind: "downloads", title: message.title, body: null, path: "/library/x", read_at: null },
    ]);
    expect(await pushed(userId)).toMatchObject([{ message, urgency: "normal" }]);
  });

  it("files each kind under its icon, and pushes it", async () => {
    const icons: Record<PushTopic, NoticeKind> = {
      finished: "downloads",
      failed: "downloads",
      copies: "downloads",
      large_downloads: "downloads",
      recordings: "downloads",
      new_videos: "subscriptions",
      subscription_checks: "subscriptions",
      live: "streams",
      stream_checks: "streams",
      shares: "shares",
      groups: "groups",
    };
    for (const topic of PUSH_TOPICS) {
      const userId = await user();
      await sendNotice(deps(), { userId, topic, message, urgency: "normal" });
      expect(await listedNotices(t.db, userId), topic).toMatchObject([{ kind: icons[topic] }]);
      expect(await pushed(userId), topic).toHaveLength(1);
    }
  });

  it("leaves a kind turned off in the bell out of it, and still pushes it", async () => {
    for (const topic of PUSH_TOPICS) {
      const userId = await user();
      await turnOff(t.db, userId, { bell: [topic] });
      await sendNotice(deps(), { userId, topic, message, urgency: "normal" });
      expect(await listedNotices(t.db, userId), topic).toEqual([]);
      expect(await pushed(userId), topic).toMatchObject([{ message }]);
    }
  });

  it("still files a kind whose pushes are off, but pushes nothing", async () => {
    for (const topic of PUSH_TOPICS) {
      const userId = await user();
      await turnOff(t.db, userId, { push: [topic] });
      await sendNotice(deps(), { userId, topic, message, urgency: "normal" });
      expect(await listedNotices(t.db, userId), topic).toHaveLength(1);
      expect(await pushed(userId), topic).toEqual([]);
    }
  });

  it("goes by the notice's own kind alone", async () => {
    for (const topic of PUSH_TOPICS) {
      const userId = await user();
      await turnOff(t.db, userId, {
        bell: NOTICE_TOPICS.filter((o) => o !== topic),
        push: PUSH_TOPICS.filter((o) => o !== topic),
      });
      await sendNotice(deps(), { userId, topic, message, urgency: "normal" });
      expect(await listedNotices(t.db, userId), topic).toHaveLength(1);
      expect(await pushed(userId), topic).toHaveLength(1);
    }
  });

  it("says something else where the first is turned off, in the bell and on the devices apart", async () => {
    const instead = {
      topic: "finished" as const,
      message: { title: "10 videos are ready", path: "/", tag: "request-1" },
      urgency: "normal" as const,
    };
    const failed = { title: "2 of 12 downloads failed", path: "/downloads", tag: "request-1" };
    const said = async (off: Parameters<typeof turnOff>[2]) => {
      const userId = await user();
      await turnOff(t.db, userId, off);
      await sendNotice(deps(), {
        userId,
        topic: "failed",
        message: failed,
        urgency: "high",
        instead,
      });
      return {
        bell: (await listedNotices(t.db, userId)).map((x) => x.title),
        push: (await pushed(userId)).map((x) => [x.message.title, x.urgency]),
      };
    };
    expect(await said({})).toEqual({ bell: [failed.title], push: [[failed.title, "high"]] });
    expect(await said({ push: ["failed"] })).toEqual({
      bell: [failed.title],
      push: [[instead.message.title, "normal"]],
    });
    expect(await said({ bell: ["failed"] })).toEqual({
      bell: [instead.message.title],
      push: [[failed.title, "high"]],
    });
    expect(await said({ bell: ["failed", "finished"], push: ["failed", "finished"] })).toEqual({
      bell: [],
      push: [],
    });
  });

  it("says whether the bell has it, and takes back one that is no longer true", async () => {
    const userId = await user();
    const notice = { userId, topic: "failed" as const, message, urgency: "high" as const };
    expect(await sendNotice(deps(), notice)).toBe(true);
    await turnOff(t.db, userId, { bell: ["finished"] });
    expect(await sendNotice(deps(), { ...notice, topic: "finished" })).toBe(false);
    expect(await listedNotices(t.db, userId)).toHaveLength(1);
    const other = { ...message, tag: "request-2" };
    await sendNotice(deps(), { ...notice, message: other });
    const nudge = nextMessage(bus, "uroboros_downloads");
    await withdrawNotice(t.db, userId, message.tag);
    expect(JSON.parse(await nudge)).toEqual({ kind: "notice", userId });
    expect(await listedNotices(t.db, userId)).toMatchObject([{ tag: "request-2" }]);
  });

  it("files without pushing when told not to (a subscription's own switch)", async () => {
    const userId = await user();
    await sendNotice(deps(), {
      userId,
      topic: "new_videos",
      message: { title: "New from Blender", path: "/subscriptions/s", tag: "subscription-s" },
      urgency: "normal",
      push: false,
    });
    expect(await listedNotices(t.db, userId)).toMatchObject([{ kind: "subscriptions" }]);
    expect(await pushed(userId)).toEqual([]);
  });

  it("replaces a notice with the same tag, unread again; untagged ones stack", async () => {
    const userId = await user();
    await sendNotice(deps(), { userId, topic: "finished", message, urgency: "normal" });
    await t.db
      .updateTable("notices")
      .set({ read_at: new Date() })
      .where("user_id", "=", userId)
      .execute();
    await sendNotice(deps(), {
      userId,
      topic: "finished",
      message: { ...message, title: "2 videos from Shorts are ready", body: "a\nb" },
      urgency: "normal",
    });
    const plain = { title: "Hello", path: "/" };
    await sendNotice(deps(), { userId, topic: "shares", message: plain, urgency: "normal" });
    await sendNotice(deps(), { userId, topic: "shares", message: plain, urgency: "normal" });
    const listed = await listedNotices(t.db, userId);
    expect(listed.map((l) => l.title)).toEqual([
      "Hello",
      "Hello",
      "2 videos from Shorts are ready",
    ]);
    expect(listed[2]).toMatchObject({ body: "a\nb", read_at: null });
  });
});
