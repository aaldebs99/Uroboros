import type { CheckSchedule } from "@uroboros/contract";
import { CronExpressionParser } from "cron-parser";
import { ApiError } from "../api/errors.ts";

/**
 * A subscription's check schedule (docs/automation.md): every N minutes, a standard 5-field cron
 * in an IANA timezone, manual (no scheduled checks at all), or WebSub push from YouTube with a
 * backup check every N minutes. All but manual are held to the deployment's shortest interval
 * (`UROBOROS_MIN_CHECK_INTERVAL_MINUTES`), a cron by the gap between its next runs. Push is stored
 * as `push` with the backup in `interval_minutes`, so the scheduler runs the backup like any
 * interval.
 */

/** Enough runs to catch a cron that bunches up somewhere in its day ("0,1 9 * * *"). */
const RUNS_CHECKED = 200;

/** Whether `tz` is a timezone this Node knows (`Intl`'s IANA names, "UTC" included). */
function knownTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function minutesText(minutes: number): string {
  return minutes === 1 ? "1 minute" : `${String(minutes)} minutes`;
}

/** The shortest gap, in minutes, between a cron's next runs. */
function shortestGap(expression: string, tz: string): number {
  const runs = CronExpressionParser.parse(expression, { tz, currentDate: new Date() });
  let previous = runs.next().getTime();
  let shortest = Number.POSITIVE_INFINITY;
  for (let i = 1; i < RUNS_CHECKED && runs.hasNext(); i++) {
    const at = runs.next().getTime();
    shortest = Math.min(shortest, (at - previous) / 60_000);
    previous = at;
  }
  return shortest;
}

function checkCron(expression: string, tz: string, min: number): void {
  if (expression.split(/\s+/).length !== 5) {
    throw new ApiError(
      "bad_request",
      "a cron schedule has 5 fields: minute, hour, day of month, month, day of week",
    );
  }
  if (!knownTimezone(tz)) throw new ApiError("bad_request", `unknown timezone: ${tz}`);
  let gap: number;
  try {
    gap = shortestGap(expression, tz);
  } catch {
    throw new ApiError("bad_request", `not a valid cron schedule: ${expression}`);
  }
  if (gap < min) {
    throw new ApiError(
      "bad_request",
      `that schedule runs every ${minutesText(Math.round(gap))}; the shortest allowed is ${minutesText(min)}`,
    );
  }
}

/** Refuses a schedule that runs more often than `min` minutes, or a cron that doesn't parse. */
export function checkSchedule(schedule: CheckSchedule, min: number): void {
  switch (schedule.kind) {
    case "manual":
      return;
    case "interval":
    case "websub":
      if (schedule.minutes < min) {
        throw new ApiError("bad_request", `checks run at most every ${minutesText(min)}`);
      }
      return;
    case "cron":
      checkCron(schedule.expression.trim(), schedule.timezone, min);
  }
}

/**
 * The columns a schedule is stored in: at most one of interval and cron set, neither for manual;
 * push with its backup interval.
 */
export function scheduleColumns(schedule: CheckSchedule): {
  interval_minutes: number | null;
  cron: string | null;
  cron_tz: string | null;
  push: boolean;
} {
  switch (schedule.kind) {
    case "manual":
      return { interval_minutes: null, cron: null, cron_tz: null, push: false };
    case "interval":
      return { interval_minutes: schedule.minutes, cron: null, cron_tz: null, push: false };
    case "websub":
      return { interval_minutes: schedule.minutes, cron: null, cron_tz: null, push: true };
    case "cron":
      return {
        interval_minutes: null,
        cron: schedule.expression.trim().replace(/\s+/g, " "),
        cron_tz: schedule.timezone,
        push: false,
      };
  }
}

export interface ScheduleRow {
  interval_minutes: number | null;
  cron: string | null;
  cron_tz: string | null;
  /** Checked by push, `interval_minutes` its backup; the scheduler needs only the interval. */
  push?: boolean;
}

/** The stored schedule as the contract has it. */
export function scheduleOf(row: ScheduleRow): CheckSchedule {
  if (row.push === true && row.interval_minutes !== null) {
    return { kind: "websub", minutes: row.interval_minutes };
  }
  if (row.cron !== null) {
    return { kind: "cron", expression: row.cron, timezone: row.cron_tz ?? "UTC" };
  }
  if (row.interval_minutes !== null) return { kind: "interval", minutes: row.interval_minutes };
  return { kind: "manual" };
}

/** The next tick of the row's cron after `after`, in its timezone. */
function nextCronTick(row: ScheduleRow, after: Date): Date {
  return CronExpressionParser.parse(row.cron ?? "", {
    tz: row.cron_tz ?? "UTC",
    currentDate: after,
  })
    .next()
    .toDate();
}

/**
 * When a schedule's first check is due, as it is created, changed or resumed: an interval counts
 * from the last check (a new one checks at once), never earlier than now; a cron waits for its
 * next tick; a manual schedule has none (null), so nothing ever falls due.
 */
export function firstCheckAt(row: ScheduleRow, lastCheckedAt: Date | null, now: Date): Date | null {
  if (row.cron !== null) return nextCronTick(row, now);
  if (row.interval_minutes === null) return null;
  if (lastCheckedAt === null) return now;
  const due = lastCheckedAt.getTime() + row.interval_minutes * 60_000;
  return new Date(Math.max(now.getTime(), due));
}

/**
 * When the check after one due at `due` is: the interval's next step after now, counted from the
 * due time so the schedule keeps its rhythm, skipping steps missed meanwhile;
 * or the cron's next tick; none (null) for a manual schedule.
 */
export function nextCheckAfter(row: ScheduleRow, due: Date, now: Date): Date | null {
  if (row.cron !== null) return nextCronTick(row, now);
  if (row.interval_minutes === null) return null;
  const step = Math.max(1, row.interval_minutes) * 60_000;
  const steps = Math.floor((now.getTime() - due.getTime()) / step) + 1;
  return new Date(due.getTime() + Math.max(1, steps) * step);
}
