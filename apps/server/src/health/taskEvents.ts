import type { TaskEvent, TaskEventsPage, TaskKind, TaskOutcome } from "@uroboros/contract";
import { sql, type Kysely } from "kysely";
import type { Logger } from "pino";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";

/**
 * Admin › Health's Events (docs/health.md "Events"): every run of the server's automated tasks,
 * what it did, and whose subscription or saved stream channel it was for. Each task notes its own
 * runs (`noteTaskEvent`); the page reads them newest first; the leader's sweeper keeps a week.
 */

/** How long a run stays in the log. */
export const TASK_EVENTS_KEEP_DAYS = 7;
/** How many runs a page of Events holds. */
export const TASK_EVENTS_PAGE = 50;
const SUMMARY_CHARS = 500;
const DETAIL_CHARS = 1000;

/** One run, as the task that made it notes it. */
export interface TaskRun {
  task: TaskKind;
  outcome: TaskOutcome;
  /** What the run did, in a line. */
  summary: string;
  /** A failure's message, already redacted. */
  detail?: string | null;
  /** When the run began (`Date.now()`): its duration is counted from it. */
  startedAt?: number;
  userId?: string | null;
  /** The subscription's or channel's name now, kept for after it is gone. */
  subject?: string | null;
  subscriptionId?: string | null;
  channelId?: string | null;
  mediaId?: string | null;
}

/** `text` without NULs (a text column refuses them), cut to `max` characters. */
function clip(text: string, max: number): string {
  const clean = text.replaceAll("\0", "");
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** "2026-12-31 15:00 UTC", for a summary: the log is read in every time zone. */
export const utcText = (at: Date) => `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** A failure's own words, for a run's detail. */
export const failureText = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/**
 * Notes one run. It never throws: a log that can't be written is only logged, so the task itself
 * goes on as it would have.
 */
export async function noteTaskEvent(
  deps: { db: Kysely<Database>; logger: Logger },
  run: TaskRun,
): Promise<void> {
  try {
    await deps.db
      .insertInto("task_events")
      .values({
        task: run.task,
        outcome: run.outcome,
        summary: clip(run.summary, SUMMARY_CHARS) || run.task,
        detail:
          run.detail === undefined || run.detail === null ? null : clip(run.detail, DETAIL_CHARS),
        duration_ms:
          run.startedAt === undefined ? null : Math.max(0, Math.round(Date.now() - run.startedAt)),
        user_id: run.userId ?? null,
        subject: run.subject ?? null,
        subscription_id: run.subscriptionId ?? null,
        channel_id: run.channelId ?? null,
        media_id: run.mediaId ?? null,
      })
      .execute();
  } catch (err) {
    deps.logger.warn({ err, task: run.task }, "could not log an automated task's run");
  }
}

interface EventsCursor {
  at: string;
  id: string;
}

const encode = (c: EventsCursor) => Buffer.from(JSON.stringify([c.at, c.id])).toString("base64url");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const badCursor = () => new ApiError("bad_request", "not a valid cursor");

/** Throws `bad_request` for anything this server did not make. */
function decode(raw: string): EventsCursor {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      parsed.every((p) => typeof p === "string") &&
      !Number.isNaN(Date.parse(parsed[0] as string)) &&
      UUID.test(parsed[1] as string)
    ) {
      const [at, id] = parsed as [string, string];
      return { at, id };
    }
  } catch {
    // reported below
  }
  throw badCursor();
}

/** A time JavaScript reads but Postgres doesn't ("1") fails the cast (22007, 22008): it's 400. */
function badCursorTime(err: unknown): never {
  const code = (err as { code?: string }).code;
  if (code === "22007" || code === "22008" || code === "22P02") throw badCursor();
  throw err;
}

export interface TaskEventsQuery {
  task?: TaskKind | undefined;
  outcome?: TaskOutcome | undefined;
  /** The `nextCursor` of the page before. */
  cursor?: string | undefined;
}

/**
 * A page of runs, newest first, as `viewerId` (an admin) sees them: the subscriptions and videos it
 * links are their own.
 */
export async function listTaskEvents(
  db: Kysely<Database>,
  viewerId: string,
  query: TaskEventsQuery = {},
): Promise<TaskEventsPage> {
  let q = db
    .selectFrom("task_events as t")
    .leftJoin("users as u", "u.id", "t.user_id")
    .leftJoin("subscriptions as s", "s.id", "t.subscription_id")
    .leftJoin("stream_channels as c", "c.id", "t.channel_id")
    .leftJoin("media as m", "m.id", "t.media_id")
    .select([
      "t.id",
      "t.at",
      sql<string>`t.at::text`.as("at_text"),
      "t.task",
      "t.outcome",
      "t.summary",
      "t.detail",
      "t.duration_ms",
      "t.user_id",
      "u.display_name",
      sql<string | null>`coalesce(s.title, c.name, t.subject)`.as("subject"),
      "t.subscription_id",
      "s.user_id as subscription_owner",
      "t.media_id",
      "m.title as media_title",
    ]);
  if (query.task !== undefined) q = q.where("t.task", "=", query.task);
  if (query.outcome !== undefined) q = q.where("t.outcome", "=", query.outcome);
  if (query.cursor !== undefined) {
    const c = decode(query.cursor);
    q = q.where(sql<boolean>`(t.at, t.id) < (${c.at}::timestamptz, ${c.id}::uuid)`);
  }
  const rows = await q
    .orderBy("t.at", "desc")
    .orderBy("t.id", "desc")
    .limit(TASK_EVENTS_PAGE + 1)
    .execute()
    .catch(badCursorTime);
  const page = rows.slice(0, TASK_EVENTS_PAGE);
  const entryOf = await viewerEntries(
    db,
    viewerId,
    page.flatMap((r) => (r.media_id === null ? [] : [r.media_id])),
  );
  const last = page.at(-1);
  return {
    events: page.map((r): TaskEvent => ({
      id: r.id,
      at: new Date(r.at).toISOString(),
      task: r.task,
      outcome: r.outcome,
      summary: r.summary,
      detail: r.detail,
      durationMs: r.duration_ms,
      person:
        r.user_id === null || r.display_name === null
          ? null
          : { id: r.user_id, name: r.display_name },
      subject: r.subject,
      subscriptionId: r.subscription_owner === viewerId ? r.subscription_id : null,
      video:
        r.media_id === null
          ? null
          : { title: r.media_title, entryId: entryOf.get(r.media_id) ?? null },
    })),
    nextCursor:
      rows.length > TASK_EVENTS_PAGE && last !== undefined
        ? encode({ at: last.at_text, id: last.id })
        : null,
  };
}

/** The viewer's own entry (their newest) for each of these videos they hold. */
async function viewerEntries(
  db: Kysely<Database>,
  viewerId: string,
  mediaIds: string[],
): Promise<Map<string, string>> {
  if (mediaIds.length === 0) return new Map();
  const entries = await db
    .selectFrom("library_entries")
    .select(["id", "media_id"])
    .where("user_id", "=", viewerId)
    .where("media_id", "in", [...new Set(mediaIds)])
    .orderBy("added_at")
    .execute();
  // Oldest first, so the newest of a video's entries is the one kept.
  return new Map(entries.map((e) => [e.media_id, e.id]));
}

/** Drops runs older than a week; returns how many went. */
export async function sweepOldTaskEvents(db: Kysely<Database>): Promise<number> {
  const r = await db
    .deleteFrom("task_events")
    .where("at", "<", sql<Date>`now() - make_interval(days => ${TASK_EVENTS_KEEP_DAYS})`)
    .executeTakeFirst();
  return Number(r.numDeletedRows);
}
