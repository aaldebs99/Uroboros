import type { Kysely } from "kysely";
import type { Database } from "../../db/schema.ts";
import type { AtomEntry } from "./atom.ts";

/** What `freshVideos` needs of a subscription. */
export interface SeenBy {
  id: string;
  last_checked_at: Date | null;
}

/**
 * The videos among `entries` worth a check (docs/automation.md#watching-for-new-videos): published
 * since the subscription's last check, and not in what it has seen. A video its listing never shows
 * (members only) stops counting once a check has run after it came out, so it doesn't queue a
 * check at every look; a subscription not checked yet has its first check queued already.
 */
export async function freshVideos(
  db: Kysely<Database>,
  sub: SeenBy,
  entries: readonly AtomEntry[],
): Promise<string[]> {
  const since = sub.last_checked_at;
  if (since === null) return [];
  const newer = [
    ...new Set(
      entries
        .filter((e) => e.published !== null && e.published.getTime() > since.getTime())
        .map((e) => e.videoId),
    ),
  ];
  if (newer.length === 0) return [];
  const seen = await db
    .selectFrom("subscription_items")
    .select("video_id")
    .where("subscription_id", "=", sub.id)
    .where("extractor", "=", "youtube")
    .where("video_id", "in", newer)
    .execute();
  const known = new Set(seen.map((r) => r.video_id));
  return newer.filter((id) => !known.has(id));
}
