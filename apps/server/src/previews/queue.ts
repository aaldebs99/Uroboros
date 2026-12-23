import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { publishDownloadEvents, type InternalEvent } from "../downloads/events.ts";
import type { DownloadQueues } from "../downloads/queues.ts";

/**
 * Hover previews (docs/library.md "Hover previews"): one 480p copy of the whole video, with its
 * sound, per media, made by the `preview` job after a download or upload and by the leader's
 * backfill, stored under `.previews/` and served beside the thumbnail. The same job makes the
 * video's scrub previews from it (docs/library.md "Scrub previews").
 */

/** Where a media's preview is stored (UUID-named, so no other key is ever the same). */
export const previewKey = (mediaId: string): string => `.previews/${mediaId}.mp4`;
/** One job per media: a second ask while one is live adds none. */
export const previewJobKey = (mediaId: string): string => `preview:${mediaId}`;

const ATTEMPTS = 2;
const RETRY_AFTER_MS = 60_000;

/** People who hear of a change in one message at most (a notification's payload is 8000 bytes). */
const ANNOUNCE_CHUNK = 100;

/**
 * Tells the people who have `mediaId` in their library that its preview was queued, started or
 * finished, so their bells ask again (`GET /api/previews`). On a transaction, it is heard at commit.
 */
export async function announcePreview(db: Kysely<Database>, mediaId: string): Promise<void> {
  const people = await db
    .selectFrom("library_entries")
    .select("user_id")
    .distinct()
    .where("media_id", "=", mediaId)
    // In order, so the same people make the same payload (folded within a transaction).
    .orderBy("user_id")
    .execute();
  const events: InternalEvent[] = [];
  for (let i = 0; i < people.length; i += ANNOUNCE_CHUNK) {
    const userIds = people.slice(i, i + ANNOUNCE_CHUNK).map((p) => p.user_id);
    events.push({ kind: "previews", userIds });
  }
  if (events.length > 0) await publishDownloadEvents(db, events);
}

/** What a media's `preview` job has left to make. */
export interface PreviewsDue {
  /** The stored hover preview; null while it is still to make. */
  previewKey: string | null;
  /** Whether its scrub previews are still to make: none made, and none failed for good. */
  scrub: boolean;
}

/** What `mediaId`'s job has to make; null for nothing, or no such media. */
export async function previewsDue(
  db: Kysely<Database>,
  mediaId: string,
): Promise<PreviewsDue | null> {
  const media = await db
    .selectFrom("media as m")
    .select((eb) => [
      "m.preview_key",
      "m.scrub_failed_at",
      eb
        .exists(
          eb
            .selectFrom("scrub_previews as s")
            .select("s.media_id")
            .whereRef("s.media_id", "=", "m.id"),
        )
        .as("scrubbed"),
    ])
    .where("m.id", "=", mediaId)
    .executeTakeFirst();
  if (media === undefined) return null;
  const scrub = !media.scrubbed && media.scrub_failed_at === null;
  if (media.preview_key !== null && !scrub) return null;
  return { previewKey: media.preview_key, scrub };
}

/**
 * Queues a media's preview (or, when it has one, its scrub previews) and tells its people, unless
 * both are made already or a job is queued (a second profile of a video, a fetch settling again).
 */
export async function queuePreview(
  deps: { queues: Pick<DownloadQueues, "preview"> },
  mediaId: string,
  tx?: Kysely<Database>,
): Promise<void> {
  const db = tx ?? deps.queues.preview.db;
  const due = await previewsDue(db, mediaId);
  if (due === null) return;
  const added = await deps.queues.preview.add(
    "preview",
    { mediaId },
    {
      key: previewJobKey(mediaId),
      attempts: ATTEMPTS,
      backoff: { type: "fixed", delayMs: RETRY_AFTER_MS },
    },
    tx,
  );
  // The bell shows hover previews being made, never scrub previews alone.
  if (added && due.previewKey === null) await announcePreview(db, mediaId);
}
