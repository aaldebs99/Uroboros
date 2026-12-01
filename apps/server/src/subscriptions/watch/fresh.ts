import type { Kysely } from "kysely";
import type { Database } from "../../db/schema.ts";

/** The YouTube videos among `videoIds` the subscription hasn't seen (`subscription_items`). */
export async function unseen(
  db: Kysely<Database>,
  subscriptionId: string,
  videoIds: readonly string[],
): Promise<string[]> {
  const ids = [...new Set(videoIds)];
  if (ids.length === 0) return [];
  const seen = await db
    .selectFrom("subscription_items")
    .select("video_id")
    .where("subscription_id", "=", subscriptionId)
    .where("extractor", "=", "youtube")
    .where("video_id", "in", ids)
    .execute();
  const known = new Set(seen.map((r) => r.video_id));
  return ids.filter((id) => !known.has(id));
}
