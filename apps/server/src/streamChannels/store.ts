import { sql, type Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { type FoundChannel, keysOf } from "./identity.ts";

/** A person's saved stream channels (docs/streams.md#channels). */

/** The person's saved channel that `channel` is, by any key either goes by; null when none. */
export async function savedChannelId(
  db: Kysely<Database>,
  userId: string,
  channel: Pick<FoundChannel, "key" | "aliases">,
): Promise<string | null> {
  const keys = keysOf(channel);
  const row = await db
    .selectFrom("stream_channels")
    .select("id")
    .where("user_id", "=", userId)
    .where((eb) => eb.or([eb("channel_key", "in", keys), sql<boolean>`aliases && ${keys}::text[]`]))
    .executeTakeFirst();
  return row?.id ?? null;
}
