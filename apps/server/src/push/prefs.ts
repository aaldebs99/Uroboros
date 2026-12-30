import {
  NOTICE_TOPICS,
  type NoticeTopic,
  type NotificationPrefs,
  PUSH_TOPICS,
  type PushTopic,
  TOAST_TOPICS,
} from "@uroboros/contract";
import { sql, type Kysely } from "kysely";
import type { Database } from "../db/schema.ts";

/** Yes for each of `topics` that isn't in `off`. */
const without = <T extends string>(topics: readonly T[], off: readonly string[]) =>
  Object.fromEntries(topics.map((t) => [t, !off.includes(t)])) as Record<T, boolean>;

/** Those of `topics` that `choices` says no to. */
const offIn = <T extends string>(topics: readonly T[], choices: Record<T, boolean>) =>
  topics.filter((t) => !choices[t]);

/** A person's choices (docs/push.md#choosing); no row means every kind is on. */
export async function getPrefs(db: Kysely<Database>, userId: string): Promise<NotificationPrefs> {
  const row = await db
    .selectFrom("notification_prefs")
    .select(["bell_off", "push_off", "toast_off"])
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return {
    bell: without(NOTICE_TOPICS, row?.bell_off ?? []),
    push: without(PUSH_TOPICS, row?.push_off ?? []),
    toast: without(TOAST_TOPICS, row?.toast_off ?? []),
  };
}

/** What the release before's one Downloads switch covered. */
const DOWNLOAD_PUSHES: readonly PushTopic[] = [
  "finished",
  "failed",
  "copies",
  "large_downloads",
  "recordings",
];

export async function setPrefs(
  db: Kysely<Database>,
  userId: string,
  prefs: NotificationPrefs,
): Promise<NotificationPrefs> {
  const row = {
    bell_off: offIn(NOTICE_TOPICS, prefs.bell),
    push_off: offIn(PUSH_TOPICS, prefs.push),
    toast_off: offIn(TOAST_TOPICS, prefs.toast),
    // The release before's switches, should it run again: Downloads is on while any of its kinds is.
    downloads: DOWNLOAD_PUSHES.some((t) => prefs.push[t]),
    shares: prefs.push.shares,
    groups: prefs.push.groups,
  };
  await db
    .insertInto("notification_prefs")
    .values({ user_id: userId, ...row })
    .onConflict((oc) => oc.column("user_id").doUpdateSet(row))
    .execute();
  return prefs;
}

/** Which of `userIds` turned `topic` off in the list under their bell, or as a toast. */
export async function turnedOffAmong(
  db: Kysely<Database>,
  where: "bell" | "toast",
  userIds: readonly string[],
  topic: NoticeTopic,
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await db
    .selectFrom("notification_prefs")
    .select("user_id")
    .where("user_id", "in", userIds)
    .where(sql<boolean>`${topic} = ANY(${sql.ref(`${where}_off`)})`)
    .execute();
  return new Set(rows.map((r) => r.user_id));
}
