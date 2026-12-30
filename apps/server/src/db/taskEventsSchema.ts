import type { ColumnType, Generated } from "kysely";

/** Admin › Health's Events (docs/health.md "Events"), kept apart from schema.ts. */

/** The automated tasks whose runs are logged. */
export type TaskKindValue =
  | "subscription_check"
  | "channel_check"
  | "sponsorblock_recheck"
  | "auto_refetch"
  | "storage_cleanup"
  | "retention"
  | "websub";

/** How a run went: it changed something, it found nothing to do, or it failed. */
export type TaskOutcomeValue = "did_something" | "nothing" | "failed";

/** `task_events`: every run of an automated task, for the admin; kept a week. */
export interface TaskEventsTable {
  id: Generated<string>;
  at: ColumnType<Date, Date | string | undefined, Date | string>;
  task: TaskKindValue;
  outcome: TaskOutcomeValue;
  summary: string;
  detail: ColumnType<string | null, string | null | undefined, string | null>;
  duration_ms: ColumnType<number | null, number | null | undefined, number | null>;
  user_id: ColumnType<string | null, string | null | undefined, string | null>;
  /** The subscription's or channel's name when the run logged it. */
  subject: ColumnType<string | null, string | null | undefined, string | null>;
  subscription_id: ColumnType<string | null, string | null | undefined, string | null>;
  channel_id: ColumnType<string | null, string | null | undefined, string | null>;
  media_id: ColumnType<string | null, string | null | undefined, string | null>;
}
