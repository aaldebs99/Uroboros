import type { NoticeTopic, PushTopic } from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { Database } from "../src/db/schema.ts";

/** A person's filed notices (the bell's list), newest first. */
export async function listedNotices(db: Kysely<Database>, userId: string) {
  return db
    .selectFrom("notices")
    .select(["kind", "title", "body", "path", "tag", "read_at"])
    .where("user_id", "=", userId)
    .orderBy("created_at", "desc")
    .execute();
}

/** Has the person turn `bell`'s kinds off in the bell and `push`'s on their devices, and no others. */
export async function turnOff(
  db: Kysely<Database>,
  userId: string,
  off: { bell?: NoticeTopic[]; push?: PushTopic[] },
): Promise<void> {
  const row = { bell_off: off.bell ?? [], push_off: off.push ?? [] };
  await db
    .insertInto("notification_prefs")
    .values({ user_id: userId, ...row })
    .onConflict((oc) => oc.column("user_id").doUpdateSet(row))
    .execute();
}
