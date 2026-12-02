import type { Subscription, SubscriptionFilters } from "@uroboros/contract";
import { describe, expect, it } from "vitest";

import { overlay, startBulk, withReset, withValue, type BulkState } from "@/lib/bulkForm";
import { subscriptionFixture } from "@/test/subscriptions";

import {
  durationConflicts,
  SUBSCRIPTION_SETTINGS as spec,
  subscriptionEdits,
} from "./bulkSettings";
import type { FormValues, SubscriptionSetting } from "./formValues";

const filters = (over: Partial<SubscriptionFilters>): SubscriptionFilters => ({
  titleInclude: null,
  titleExclude: null,
  minDuration: null,
  maxDuration: null,
  uploadedAfter: null,
  excludeShorts: false,
  excludeLive: false,
  ...over,
});

/** A channel and a playlist that differ on nearly everything. */
const a = subscriptionFixture({
  id: "0190a3f2-7c1e-7000-8000-00000000000a",
  title: "A",
  filters: filters({ titleInclude: "dragon", minDuration: 60 }),
  retention: { keepLast: 20, deleteWatchedAfterDays: 7 },
  schedule: { kind: "interval", minutes: 360 },
  notify: true,
});
const b = subscriptionFixture({
  id: "0190a3f2-7c1e-7000-8000-00000000000b",
  kind: "playlist",
  title: "B",
  filters: filters({ titleExclude: "trailer", maxDuration: 600 }),
  retention: { keepLast: null, deleteWatchedAfterDays: 30 },
  schedule: { kind: "cron", expression: "0 9 * * *", timezone: "Europe/Oslo" },
  notify: false,
});
const subs: Subscription[] = [a, b];

const set = <K extends keyof FormValues>(
  s: BulkState<FormValues, SubscriptionSetting>,
  key: K,
  value: FormValues[K],
) => withValue(s, spec, key, value);

describe("a subscription bulk edit", () => {
  it("sends each its own filters with only the changed one different", () => {
    const s = set(startBulk(subs, spec), "excludeLive", true);
    expect(subscriptionEdits(subs, s)).toEqual([
      { id: a.id, patch: { filters: { ...a.filters, excludeLive: true } } },
      { id: b.id, patch: { filters: { ...b.filters, excludeLive: true } } },
    ]);
  });

  it("excludes Shorts on the playlist alone, the one setting a channel doesn't take", () => {
    const s = set(startBulk(subs, spec), "excludeShorts", true);
    expect(subscriptionEdits(subs, s)).toEqual([
      { id: b.id, patch: { filters: { ...b.filters, excludeShorts: true } } },
    ]);
  });

  it("changes how many to keep, each keeping its own watched rule", () => {
    const s = set(startBulk(subs, spec), "keepLast", "5");
    expect(subscriptionEdits(subs, s)).toEqual([
      { id: a.id, patch: { retention: { keepLast: 5, deleteWatchedAfterDays: 7 } } },
      { id: b.id, patch: { retention: { keepLast: 5, deleteWatchedAfterDays: 30 } } },
    ]);
  });

  it("sets one schedule for them all, and nothing else", () => {
    const s = set(startBulk(subs, spec), "scheduleMode", "manual");
    expect(subscriptionEdits(subs, s)).toEqual([
      { id: a.id, patch: { schedule: { kind: "manual" } } },
      { id: b.id, patch: { schedule: { kind: "manual" } } },
    ]);
  });

  it("turns notifications on only where they are off", () => {
    const s = set(startBulk(subs, spec), "notify", true);
    expect(subscriptionEdits(subs, s)).toEqual([{ id: b.id, patch: { notify: true } }]);
  });

  it("sends nothing once a change is reset", () => {
    let s = set(startBulk(subs, spec), "notify", true);
    s = withReset(s, spec, "notify");
    expect(subscriptionEdits(subs, s)).toEqual([]);
  });

  it("names the subscriptions a new shortest length would put above their own longest", () => {
    const s = set(startBulk(subs, spec), "minMinutes", "20");
    // B allows at most 10 minutes; A has no longest.
    expect(durationConflicts(subs, (sub) => overlay(s, spec, sub).next)).toEqual(["B"]);
  });
});
