import type { NoticeTopic, PushTopic, ToastTopic } from "@uroboros/contract";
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

/** Has the person turn off these kinds in the bell, on their devices and as toasts, and no others. */
export async function turnOff(
  db: Kysely<Database>,
  userId: string,
  off: { bell?: NoticeTopic[]; push?: PushTopic[]; toast?: ToastTopic[] },
): Promise<void> {
  const row = {
    bell_off: off.bell ?? [],
    push_off: off.push ?? [],
    toast_off: off.toast ?? [],
  };
  await db
    .insertInto("notification_prefs")
    .values({ user_id: userId, ...row })
    .onConflict((oc) => oc.column("user_id").doUpdateSet(row))
    .execute();
}
