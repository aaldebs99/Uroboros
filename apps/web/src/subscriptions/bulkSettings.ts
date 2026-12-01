import type { Subscription, SubscriptionEdit } from "@uroboros/contract";

import { bulkPatches, type BulkSpec, type BulkState } from "@/lib/bulkForm";

import {
  filtersOf,
  fromSubscription,
  scheduleOf,
  toPatch,
  type FormValues,
  type SubscriptionSetting,
} from "./formValues";

/**
 * Editing several subscriptions with one form (docs/automation.md#editing-several-at-once): each
 * setting on its own, so changing one leaves every subscription's others its own.
 */
type Spec = BulkSpec<FormValues, SubscriptionSetting, Subscription>;

const one = (key: keyof FormValues) => ({ keys: [key] });

export const SUBSCRIPTION_SETTINGS: Spec = {
  units: {
    profileId: one("profileId"),
    autoDownload: one("autoDownload"),
    schedule: {
      keys: ["scheduleMode", "everyValue", "everyUnit", "cron", "timezone"],
      same: (a, b) => JSON.stringify(scheduleOf(a)) === JSON.stringify(scheduleOf(b)),
    },
    delayHours: one("delayHours"),
    titleInclude: one("titleInclude"),
    titleExclude: one("titleExclude"),
    minMinutes: one("minMinutes"),
    maxMinutes: one("maxMinutes"),
    uploadedAfter: one("uploadedAfter"),
    excludeShorts: one("excludeShorts"),
    excludeLive: one("excludeLive"),
    keepLast: one("keepLast"),
    deleteWatchedAfterDays: one("deleteWatchedAfterDays"),
    notify: one("notify"),
  },
  valuesOf: fromSubscription,
  // A channel leaves Shorts out by not following its Shorts tab: the filter is a playlist's.
  applies: (unit, sub) => unit !== "excludeShorts" || sub.kind === "playlist",
};

/** Each setting's name, as the form labels it. */
export const SETTING_LABELS: Record<SubscriptionSetting, string> = {
  profileId: "Format",
  autoDownload: "Auto-download",
  schedule: "Check for new videos",
  delayHours: "Wait before downloading",
  titleInclude: "Title must match",
  titleExclude: "Title must not match",
  minMinutes: "At least (minutes)",
  maxMinutes: "At most (minutes)",
  uploadedAfter: "Uploaded on or after",
  excludeShorts: "Exclude Shorts",
  excludeLive: "Exclude live streams",
  keepLast: "Keep only the newest",
  deleteWatchedAfterDays: "Remove watched after (days)",
  notify: "Notifications",
};

/** Each subscription's own edit, as its one-subscription form would send it; none left as it was. */
export const subscriptionEdits = (
  subs: readonly Subscription[],
  state: BulkState<FormValues, SubscriptionSetting>,
): SubscriptionEdit[] => bulkPatches(subs, state, SUBSCRIPTION_SETTINGS, toPatch, (s) => s.id);

/** The subscriptions whose shortest length would come out above their longest, as `nextOf` sets them. */
export function durationConflicts(
  subs: readonly Subscription[],
  nextOf: (sub: Subscription) => FormValues,
): string[] {
  return subs.flatMap((sub) => {
    const f = filtersOf(nextOf(sub));
    const conflict =
      f.minDuration !== null && f.maxDuration !== null && f.minDuration > f.maxDuration;
    return conflict ? [sub.title ?? sub.url] : [];
  });
}
