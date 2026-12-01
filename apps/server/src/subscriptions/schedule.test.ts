import { describe, expect, it } from "vitest";
import {
  checkSchedule,
  firstCheckAt,
  nextCheckAfter,
  scheduleColumns,
  scheduleOf,
} from "./schedule.ts";

const hourly = { interval_minutes: 60, cron: null, cron_tz: null };
const berlin = { interval_minutes: null, cron: "0 */6 * * *", cron_tz: "Europe/Berlin" };
const manual = { interval_minutes: null, cron: null, cron_tz: null };
const at = (iso: string) => new Date(iso);

describe("firstCheckAt", () => {
  it("checks a new interval subscription at once", () => {
    const now = at("2026-11-23T10:00:00Z");
    expect(firstCheckAt(hourly, null, now)).toEqual(now);
  });

  it("counts an interval from the last check, never earlier than now", () => {
    const now = at("2026-11-23T10:00:00Z");
    expect(firstCheckAt(hourly, at("2026-11-23T09:30:00Z"), now)).toEqual(
      at("2026-11-23T10:30:00Z"),
    );
    expect(firstCheckAt(hourly, at("2026-11-23T07:00:00Z"), now)).toEqual(now);
  });

  it("waits for a cron's next tick in its timezone", () => {
    // 10:00 UTC is 11:00 in Berlin: the next 6-hourly tick is 12:00 Berlin, 11:00 UTC.
    expect(firstCheckAt(berlin, null, at("2026-11-23T10:00:00Z"))).toEqual(
      at("2026-11-23T11:00:00Z"),
    );
  });
});

describe("nextCheckAfter", () => {
  it("moves an interval on from its due time, skipping runs missed meanwhile", () => {
    const due = at("2026-11-23T10:00:00Z");
    expect(nextCheckAfter(hourly, due, at("2026-11-23T10:00:05Z"))).toEqual(
      at("2026-11-23T11:00:00Z"),
    );
    expect(nextCheckAfter(hourly, due, at("2026-11-23T13:20:00Z"))).toEqual(
      at("2026-11-23T14:00:00Z"),
    );
  });

  it("moves a cron to its next tick after now", () => {
    expect(nextCheckAfter(berlin, at("2026-11-23T11:00:00Z"), at("2026-11-23T11:00:01Z"))).toEqual(
      at("2026-11-23T17:00:00Z"),
    );
  });
});

describe("a Manually schedule", () => {
  it("is stored as neither an interval nor a cron, and read back as manual", () => {
    expect(() => {
      checkSchedule({ kind: "manual" }, 60);
    }).not.toThrow();
    expect(scheduleColumns({ kind: "manual" })).toEqual({ ...manual, push: false });
    expect(scheduleOf(manual)).toEqual({ kind: "manual" });
  });

  it("has no first check", () => {
    expect(firstCheckAt(manual, null, at("2026-11-23T10:00:00Z"))).toBeNull();
    expect(firstCheckAt(manual, at("2026-11-23T09:00:00Z"), at("2026-11-23T10:00:00Z"))).toBeNull();
  });
});

describe("push from YouTube", () => {
  it("is stored as its backup interval with push set, read back as push, and held to the minimum", () => {
    const columns = scheduleColumns({ kind: "websub", minutes: 1440 });
    expect(columns).toEqual({ interval_minutes: 1440, cron: null, cron_tz: null, push: true });
    expect(scheduleOf(columns)).toEqual({ kind: "websub", minutes: 1440 });
    expect(scheduleOf({ ...columns, push: false })).toEqual({ kind: "interval", minutes: 1440 });
    expect(() => {
      checkSchedule({ kind: "websub", minutes: 30 }, 60);
    }).toThrow(/at most every 60 minutes/);
  });

  it("runs its backup check like an interval", () => {
    const columns = scheduleColumns({ kind: "websub", minutes: 60 });
    expect(firstCheckAt(columns, null, at("2026-11-23T10:00:00Z"))).toEqual(
      at("2026-11-23T10:00:00Z"),
    );
  });
});
