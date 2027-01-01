import {
  AdminHealth,
  SmartSearchStatus,
  TaskEventsPage,
  type TaskKind,
  type TaskOutcome,
} from "@uroboros/contract";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { getJson } from "./client";

/** How often Admin › Health reads again while open: replicas check in every 15 s. */
const REFRESH_MS = 10_000;

/** Admin › Health (docs/health.md), read when the page opens and every 10 s while it shows. */
export function useAdminHealth() {
  return useQuery({
    queryKey: ["api", "admin", "health"],
    queryFn: ({ signal }) => getJson("/api/admin/health", AdminHealth, { signal }),
    staleTime: 0,
    refetchInterval: REFRESH_MS,
  });
}

/**
 * How smart search stands (docs/smart-search.md), for admins (`enabled`): again every 10 s, where it
 * shows, until it is as it will stay.
 */
export function useSmartSearchStatus(enabled = true) {
  return useQuery({
    queryKey: ["api", "admin", "smart-search"],
    enabled,
    queryFn: ({ signal }) => getJson("/api/admin/smart-search", SmartSearchStatus, { signal }),
    refetchInterval: (query) => {
      const s = query.state.data;
      const settled =
        s === undefined ||
        s.state === "off" ||
        (s.state === "on" && s.videosRead >= s.videosWithStills);
      return settled ? false : REFRESH_MS;
    },
  });
}

/** Which runs Events shows: every task's, or one's; every outcome, or one. */
export interface TaskEventsFilter {
  task: TaskKind | null;
  outcome: TaskOutcome | null;
}

/** The query string for a page of Events: the filter, and the page before's cursor. */
function taskEventsPath(filter: TaskEventsFilter, cursor: string | null): string {
  const q = new URLSearchParams();
  if (filter.task !== null) q.set("task", filter.task);
  if (filter.outcome !== null) q.set("outcome", filter.outcome);
  if (cursor !== null) q.set("cursor", cursor);
  const query = q.toString();
  return `/api/admin/task-events${query === "" ? "" : `?${query}`}`;
}

/**
 * Admin › Health's Events (docs/health.md "Events"), newest first, a page at a time, read again
 * every 10 s while the page shows, as the rest of it is, until older runs are shown: an infinite
 * query reads every page it holds again, so only the first page alone is polled.
 */
export function useTaskEvents(filter: TaskEventsFilter) {
  return useInfiniteQuery({
    queryKey: ["api", "admin", "task-events", filter.task, filter.outcome],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      getJson(taskEventsPath(filter, pageParam), TaskEventsPage, { signal }),
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 0,
    refetchInterval: (query) => ((query.state.data?.pages.length ?? 0) > 1 ? false : REFRESH_MS),
  });
}
