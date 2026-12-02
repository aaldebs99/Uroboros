import {
  MAX_LATEST,
  type Backfill,
  type BackfillMode,
  type CheckSchedule,
  type DownloadRequest,
  type NewSubscriptionBody,
  type Retention,
  type Subscription,
  type SubscriptionFilters,
  type SubscriptionPatch,
} from "@uroboros/contract";

import type { BulkMarks } from "@/lib/bulkForm";

/** The subscription form's state: number fields stay text until they are sent. */
export interface FormValues {
  feeds: string[];
  profileId: string;
  /**
   * Checks run every `everyValue` `everyUnit`, on `cron` in `timezone`, when YouTube pushes a new
   * video (with a backup check every `everyValue` `everyUnit`), or only when asked.
   */
  scheduleMode: CheckSchedule["kind"];
  everyValue: string;
  everyUnit: EveryUnit;
  cron: string;
  timezone: string;
  delayHours: number;
  titleInclude: string;
  titleExclude: string;
  minMinutes: string;
  maxMinutes: string;
  uploadedAfter: string;
  excludeShorts: boolean;
  excludeLive: boolean;
  backfillMode: BackfillMode;
  backfillCount: string;
  keepLast: string;
  deleteWatchedAfterDays: string;
  notify: boolean;
  /** Download what passes the filters; off, it waits in the activity as New. */
  autoDownload: boolean;
}

export type EveryUnit = "minutes" | "hours" | "days";

/** Sets one form value. */
export type SetValue = <K extends keyof FormValues>(key: K, value: FormValues[K]) => void;

/**
 * The settings a bulk edit changes one at a time (`bulkSettings.ts`): the schedule's values make
 * one; the tabs followed (each its own) and the backfill (fixed once made) make none.
 */
export type SubscriptionSetting =
  | "profileId"
  | "autoDownload"
  | "schedule"
  | "delayHours"
  | "titleInclude"
  | "titleExclude"
  | "minMinutes"
  | "maxMinutes"
  | "uploadedAfter"
  | "excludeShorts"
  | "excludeLive"
  | "keepLast"
  | "deleteWatchedAfterDays"
  | "notify";

/** What each section of the subscription form gets. */
export interface SectionProps {
  v: FormValues;
  set: SetValue;
  kind: "channel" | "playlist";
  /** Editing several at once: which settings say "Mixed" or "Will change". None for one. */
  bulk?: BulkMarks<SubscriptionSetting> | undefined;
}

/** Minutes in one of each unit an interval is written in. */
export const UNIT_MINUTES: Record<EveryUnit, number> = { minutes: 1, hours: 60, days: 1440 };

/** The browser's own timezone, which a new cron schedule runs in; UTC when it can't say. */
export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** An interval in the largest unit that divides it: 1440 → 1 day, 360 → 6 hours, 90 → 90 minutes. */
function everyOf(minutes: number): { everyValue: string; everyUnit: EveryUnit } {
  if (minutes % 1440 === 0) return { everyValue: String(minutes / 1440), everyUnit: "days" };
  if (minutes % 60 === 0) return { everyValue: String(minutes / 60), everyUnit: "hours" };
  return { everyValue: String(minutes), everyUnit: "minutes" };
}

/** A new subscription checks every 6 hours; a cron starts as the same, in the browser's zone. */
const DEFAULT_SCHEDULE = {
  scheduleMode: "interval",
  everyValue: "6",
  everyUnit: "hours",
  cron: "0 */6 * * *",
} as const satisfies Partial<FormValues>;

/** Push from YouTube, where offered, with a daily backup check. */
const PUSH_SCHEDULE = {
  ...DEFAULT_SCHEDULE,
  scheduleMode: "websub",
  everyValue: "1",
  everyUnit: "days",
} as const satisfies Partial<FormValues>;

export function scheduleOf(v: FormValues): CheckSchedule {
  if (v.scheduleMode === "manual") return { kind: "manual" };
  if (v.scheduleMode === "cron") {
    return { kind: "cron", expression: v.cron.trim(), timezone: v.timezone };
  }
  const n = Number(v.everyValue);
  const minutes = Number.isFinite(n) && n > 0 ? Math.round(n * UNIT_MINUTES[v.everyUnit]) : 0;
  return { kind: v.scheduleMode, minutes: Math.max(1, minutes) };
}

function scheduleFields(schedule: CheckSchedule) {
  switch (schedule.kind) {
    case "manual":
      return { ...DEFAULT_SCHEDULE, scheduleMode: "manual" as const, timezone: browserTimezone() };
    case "interval":
      return { ...DEFAULT_SCHEDULE, ...everyOf(schedule.minutes), timezone: browserTimezone() };
    case "websub":
      return {
        ...DEFAULT_SCHEDULE,
        scheduleMode: "websub" as const,
        ...everyOf(schedule.minutes),
        timezone: browserTimezone(),
      };
    case "cron":
      return {
        ...DEFAULT_SCHEDULE,
        scheduleMode: "cron" as const,
        cron: schedule.expression,
        timezone: schedule.timezone,
      };
  }
}

const text = (s: string): string | null => (s.trim() === "" ? null : s.trim());
const whole = (s: string): number | null => {
  const n = Number(s);
  return s.trim() === "" || !Number.isFinite(n) || n < 0 ? null : Math.round(n);
};
const secondsOf = (minutes: string): number | null => {
  const n = Number(minutes);
  return minutes.trim() === "" || !Number.isFinite(n) || n < 0 ? null : Math.round(n * 60);
};
const minutesOf = (seconds: number | null): string =>
  seconds === null ? "" : String(Math.round((seconds / 60) * 100) / 100);
const textOf = (n: number | null): string => (n === null ? "" : String(n));

export function filtersOf(v: FormValues): SubscriptionFilters {
  return {
    titleInclude: text(v.titleInclude),
    titleExclude: text(v.titleExclude),
    minDuration: secondsOf(v.minMinutes),
    maxDuration: secondsOf(v.maxMinutes),
    uploadedAfter: text(v.uploadedAfter),
    excludeShorts: v.excludeShorts,
    excludeLive: v.excludeLive,
  };
}

export function retentionOf(v: FormValues): Retention {
  const keep = whole(v.keepLast);
  const days = whole(v.deleteWatchedAfterDays);
  return {
    keepLast: keep === 0 ? null : keep,
    deleteWatchedAfterDays: days === 0 ? null : days,
  };
}

export function backfillOf(v: FormValues): Backfill {
  return v.backfillMode === "newest"
    ? { mode: "newest", count: Math.min(MAX_LATEST, Math.max(1, whole(v.backfillCount) ?? 1)) }
    : { mode: v.backfillMode, count: null };
}

const blank = {
  delayHours: 0,
  titleInclude: "",
  titleExclude: "",
  minMinutes: "",
  maxMinutes: "",
  uploadedAfter: "",
  excludeShorts: false,
  excludeLive: false,
  backfillMode: "none",
  backfillCount: "10",
  keepLast: "",
  deleteWatchedAfterDays: "",
  notify: true,
  autoDownload: true,
} as const satisfies Partial<FormValues>;

/**
 * A new subscription's starting point: the preview's ticked tabs and its profile, checked by push
 * from YouTube (a daily backup) where that is on offer, else every 6 hours.
 */
export function fromRequest(req: DownloadRequest, o: { push?: boolean } = {}): FormValues {
  const ticked = req.groups.filter((g) => g.ticked && g.url !== null).map((g) => g.name);
  return {
    ...blank,
    feeds: ticked.length > 0 ? ticked : req.groups.slice(0, 1).map((g) => g.name),
    profileId: req.profileId,
    ...(o.push === true ? PUSH_SCHEDULE : DEFAULT_SCHEDULE),
    timezone: browserTimezone(),
  };
}

export function fromSubscription(sub: Subscription): FormValues {
  const f = sub.filters;
  return {
    feeds: sub.feeds.map((x) => x.name),
    profileId: sub.profileId,
    ...scheduleFields(sub.schedule),
    delayHours: sub.delayHours,
    titleInclude: f.titleInclude ?? "",
    titleExclude: f.titleExclude ?? "",
    minMinutes: minutesOf(f.minDuration),
    maxMinutes: minutesOf(f.maxDuration),
    uploadedAfter: f.uploadedAfter ?? "",
    excludeShorts: f.excludeShorts,
    excludeLive: f.excludeLive,
    backfillMode: sub.backfill.mode,
    backfillCount: textOf(sub.backfill.count),
    keepLast: textOf(sub.retention.keepLast),
    deleteWatchedAfterDays: textOf(sub.retention.deleteWatchedAfterDays),
    notify: sub.notify,
    autoDownload: sub.autoDownload,
  };
}

export function toCreateBody(v: FormValues, requestId: string): NewSubscriptionBody {
  return {
    requestId,
    feeds: v.feeds,
    profileId: v.profileId,
    schedule: scheduleOf(v),
    filters: filtersOf(v),
    delayHours: v.delayHours,
    backfill: backfillOf(v),
    retention: retentionOf(v),
    notify: v.notify,
    autoDownload: v.autoDownload,
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Only what changed since `initial`; empty when nothing did. */
export function toPatch(v: FormValues, initial: FormValues): SubscriptionPatch {
  const patch: SubscriptionPatch = {};
  if (!same(v.feeds, initial.feeds)) patch.feeds = v.feeds;
  if (v.profileId !== initial.profileId) patch.profileId = v.profileId;
  if (!same(scheduleOf(v), scheduleOf(initial))) patch.schedule = scheduleOf(v);
  if (!same(filtersOf(v), filtersOf(initial))) patch.filters = filtersOf(v);
  if (v.delayHours !== initial.delayHours) patch.delayHours = v.delayHours;
  if (!same(retentionOf(v), retentionOf(initial))) patch.retention = retentionOf(v);
  if (v.notify !== initial.notify) patch.notify = v.notify;
  if (v.autoDownload !== initial.autoDownload) patch.autoDownload = v.autoDownload;
  return patch;
}

/** A warning when the backfill would download more than retention keeps. */
export function backfillWarning(v: FormValues): string | null {
  const keep = retentionOf(v).keepLast;
  if (keep === null || v.backfillMode === "none") return null;
  const count = backfillOf(v).count;
  if (v.backfillMode === "newest" && count !== null && count <= keep) return null;
  return `Retention keeps ${String(keep)}; the rest of the backfill will be removed after it downloads.`;
}
