import type {
  StreamCheck,
  StreamCheckOutcome,
  StreamErrorKind,
  StreamRequest,
} from "@uroboros/contract";
import type { StreamReplay } from "@uroboros/ytdlp";
import { sql, type Kysely } from "kysely";
import { ApiError } from "../api/errors.ts";
import type { Database } from "../db/schema.ts";
import type { FoundChannel } from "../streamChannels/identity.ts";
import type { PendingStream } from "./link.ts";

/**
 * A pasted link checked before it is watched (docs/streams.md#checking-a-link): its probe runs as a
 * job, says what the link is and whose channel, and keeps the pull it found with yt-dlp's answer,
 * so watching it starts at once.
 */

/** The probe job of a check. */
export const checkJobKey = (checkId: string): string => `stream-check|${checkId}`;

/** What a check's probe found. */
export interface CheckFound {
  outcome: StreamCheckOutcome;
  title?: string | null;
  thumbnailUrl?: string | null;
  releaseAt?: Date | null;
  channel?: FoundChannel | null;
  pending?: PendingStream | null;
  replay?: StreamReplay | null;
  error?: { kind: StreamErrorKind; message: string; stderrTail?: string[] } | null;
}

/** A new check of `body.url` for the person, its probe still to run. */
export async function createCheck(
  db: Kysely<Database>,
  userId: string,
  body: StreamRequest,
): Promise<string> {
  const { id } = await db
    .insertInto("stream_checks")
    .values({
      user_id: userId,
      url: body.url,
      quality: body.quality,
      video_codecs: body.videoCodecs,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return id;
}

/** The person's check; 404 for anyone else's, or one swept. */
export async function ownCheck(db: Kysely<Database>, userId: string, id: string) {
  const row = await db
    .selectFrom("stream_checks")
    .selectAll()
    .where("id", "=", id)
    .where("user_id", "=", userId)
    .executeTakeFirst();
  if (row === undefined) throw new ApiError("not_found", "no such check");
  return row;
}
export type CheckRow = Awaited<ReturnType<typeof ownCheck>>;

const json = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v));

/** Records what the check's probe found; a check already settled (a lost one) is left. */
export async function recordCheck(
  db: Kysely<Database>,
  checkId: string,
  f: CheckFound,
): Promise<void> {
  await db
    .updateTable("stream_checks")
    .set({
      outcome: f.outcome,
      title: f.title ?? null,
      thumbnail_url: f.thumbnailUrl ?? null,
      release_at: f.releaseAt ?? null,
      channel: json(f.channel),
      pending: json(f.pending),
      replay: json(f.replay),
      error_kind: f.error?.kind ?? null,
      error_message: f.error?.message ?? null,
      stderr_tail: f.error?.stderrTail ?? [],
      checked_at: sql<Date>`now()`,
    })
    .where("id", "=", checkId)
    .where("outcome", "is", null)
    .execute();
}

/** The channel a check found, as it was stored. */
export const checkChannel = (row: Pick<CheckRow, "channel">): FoundChannel | null =>
  row.channel as FoundChannel | null;

/** A check as the contract has it; `savedId` is the person's saved channel it already is. */
export function toStreamCheck(row: CheckRow, savedId: string | null): StreamCheck {
  const channel = checkChannel(row);
  return {
    id: row.id,
    url: row.url,
    quality: row.quality,
    outcome: row.outcome,
    title: row.title,
    thumbnailUrl: row.thumbnail_url,
    releaseAt: row.release_at?.toISOString() ?? null,
    channel: channel === null ? null : { name: channel.name, site: channel.site, savedId },
    error:
      row.error_kind === null
        ? null
        : {
            kind: row.error_kind as StreamErrorKind,
            message: row.error_message ?? "",
            stderrTail: row.stderr_tail,
          },
  };
}
