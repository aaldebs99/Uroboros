import { describe, expect, it } from "vitest";
import {
  NOTICE_TOPICS,
  NotificationPrefs,
  PUSH_TOPICS,
  PushDevice,
  PushSubscriptionBody,
  PushTestOutcome,
  PushTestResult,
  PushView,
  TOAST_TOPICS,
} from "./index.ts";

const device = {
  id: "0190a3f2-7c1e-7000-8000-000000000001",
  label: "Firefox on Linux",
  createdAt: "2026-11-21T10:00:00.000Z",
  lastSuccessAt: null,
  failedAt: "2026-11-21T11:00:00.000Z",
};

describe("push contract", () => {
  it("parses a view with a device", () => {
    const view = PushView.parse({
      enabled: true,
      publicKey: "BPub",
      devices: [device],
      maxDevices: 10,
    });
    expect(view.devices[0]?.failedAt).toBe(device.failedAt);
  });

  it("allows a disabled view with no key", () => {
    expect(
      PushView.parse({ enabled: false, publicKey: null, devices: [], maxDevices: 10 }).publicKey,
    ).toBeNull();
  });

  it("rejects a device whose id is not a uuid", () => {
    expect(() => PushDevice.parse({ ...device, id: "nope" })).toThrow();
  });

  it("requires every subscription field", () => {
    const body = { endpoint: "https://fcm.googleapis.com/x", p256dh: "k", auth: "a", label: "" };
    expect(PushSubscriptionBody.parse(body)).toEqual(body);
    expect(() => PushSubscriptionBody.parse({ ...body, endpoint: "" })).toThrow();
    expect(() => PushSubscriptionBody.parse({ endpoint: body.endpoint })).toThrow();
  });

  it("has exactly three test outcomes", () => {
    expect(PushTestOutcome.options).toEqual(["delivered", "gone", "failed"]);
    expect(PushTestResult.parse({ outcome: "gone" }).outcome).toBe("gone");
  });
});

describe("the notification choices", () => {
  const all = (topics: readonly string[]) => Object.fromEntries(topics.map((t) => [t, true]));
  const prefs = {
    bell: all(NOTICE_TOPICS),
    push: all(PUSH_TOPICS),
    toast: all(TOAST_TOPICS),
  };

  it("says yes or no for every kind of notice, in the bell and on the devices", () => {
    expect(NOTICE_TOPICS).toHaveLength(12);
    expect(NotificationPrefs.parse(prefs)).toEqual(prefs);
    for (const topic of NOTICE_TOPICS) {
      const { [topic]: _, ...rest } = prefs.bell;
      expect(NotificationPrefs.safeParse({ ...prefs, bell: rest }).success, topic).toBe(false);
    }
  });

  it("has no push for rate limits: each waiting video files its own", () => {
    expect(PUSH_TOPICS).not.toContain("rate_limits");
    expect(PUSH_TOPICS).toHaveLength(NOTICE_TOPICS.length - 1);
    const parsed = NotificationPrefs.parse({ ...prefs, push: all(NOTICE_TOPICS) });
    expect(parsed.push).not.toHaveProperty("rate_limits");
  });

  it("has a toast only for what asks the person something", () => {
    expect(TOAST_TOPICS).toEqual(["large_downloads", "cookies"]);
    // The release before says nothing of cookies: they ask until someone turns them off.
    const before = NotificationPrefs.parse({ ...prefs, toast: { large_downloads: false } });
    expect(before.toast).toEqual({ large_downloads: false, cookies: true });
  });
});
