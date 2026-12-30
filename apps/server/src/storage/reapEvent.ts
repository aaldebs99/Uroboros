import type { TaskRun } from "../health/taskEvents.ts";

/** How a reaper pass went, as Admin › Health's Events says it (docs/health.md "Events"). */

export interface ReapResult {
  marked: number;
  renditions: number;
  /** What the renditions deleted took. */
  bytes: number;
  media: number;
  files: number;
  /** Trashed files the store refused to delete: they stay for the next pass. */
  failed: number;
}

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** "1.2 GB", in powers of 1024 as the storage pages count (the web app's `formatBytes`). */
export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return unit === 0 ? `${String(value)} B` : `${value.toFixed(1)} ${UNITS[unit] ?? ""}`;
}

const many = (n: number, one: string, more: string) => `${String(n)} ${n === 1 ? one : more}`;

export function reapRun(r: ReapResult): Pick<TaskRun, "outcome" | "summary"> {
  const parts = [
    r.renditions > 0
      ? `deleted ${many(r.renditions, "file", "files")} no one has (${formatBytes(r.bytes)})`
      : null,
    r.media > 0 ? `dropped ${many(r.media, "video", "videos")} with no file left` : null,
    r.files > 0 ? `removed ${many(r.files, "key", "keys")} from storage` : null,
    r.marked > 0 ? `marked ${many(r.marked, "file", "files")} to delete in a day` : null,
  ].filter((p): p is string => p !== null);
  if (r.failed > 0) {
    // Storage that refuses deletes keeps growing: the pass failed, whatever else it did.
    const failed = `${many(r.failed, "file", "files")} could not be deleted; retrying on the next pass`;
    return { outcome: "failed", summary: [failed, ...parts].join(", ") };
  }
  if (parts.length === 0) return { outcome: "nothing", summary: "Nothing to clean up" };
  const text = parts.join(", ");
  return { outcome: "did_something", summary: text.charAt(0).toUpperCase() + text.slice(1) };
}
