import {
  NOTICE_TOPICS,
  type NoticeTopic,
  type NotificationPrefs,
  type NotificationPrefsPatch,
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

/** `was` with what `changes` says; a kind it leaves out stays. */
const merged = <T extends string>(
  was: Record<T, boolean>,
  changes: Partial<Record<T, boolean | undefined>> = {},
) =>
  Object.fromEntries((Object.keys(was) as T[]).map((t) => [t, changes[t] ?? was[t]])) as Record<
    T,
    boolean
  >;

type OffRow = { bell_off: string[]; push_off: string[]; toast_off: string[] };
const OFF = ["bell_off", "push_off", "toast_off"] as const;

const toPrefs = (row: OffRow | undefined): NotificationPrefs => ({
  bell: without(NOTICE_TOPICS, row?.bell_off ?? []),
  push: without(PUSH_TOPICS, row?.push_off ?? []),
  toast: without(TOAST_TOPICS, row?.toast_off ?? []),
});

/** A person's choices (docs/push.md#choosing); no row means every kind is on. */
export async function getPrefs(db: Kysely<Database>, userId: string): Promise<NotificationPrefs> {
  return toPrefs(
    await db
      .selectFrom("notification_prefs")
      .select(OFF)
      .where("user_id", "=", userId)
      .executeTakeFirst(),
  );
}

/** What the release before's one Downloads switch covered. */
const DOWNLOAD_PUSHES: readonly PushTopic[] = [
  "finished",
  "failed",
  "copies",
  "large_downloads",
  "recordings",
];

/**
 * Turns on or off the kinds `patch` names and answers them all. The rest stay as they are, whichever
 * device chose them and however lately: changes at once take turns on the person's row.
 */
export async function patchPrefs(
  db: Kysely<Database>,
  userId: string,
  patch: NotificationPrefsPatch,
): Promise<NotificationPrefs> {
  return db.transaction().execute(async (tx) => {
    await tx
      .insertInto("notification_prefs")
      .values({ user_id: userId })
      .onConflict((oc) => oc.column("user_id").doNothing())
      .execute();
    const row = await tx
      .selectFrom("notification_prefs")
      .select(OFF)
      .where("user_id", "=", userId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const was = toPrefs(row);
    const prefs: NotificationPrefs = {
      bell: merged(was.bell, patch.bell),
      push: merged(was.push, patch.push),
      toast: merged(was.toast, patch.toast),
    };
    await tx
      .updateTable("notification_prefs")
      .set({
        bell_off: offIn(NOTICE_TOPICS, prefs.bell),
        push_off: offIn(PUSH_TOPICS, prefs.push),
        toast_off: offIn(TOAST_TOPICS, prefs.toast),
        // The release before's switches, should it run again: Downloads is on while any of its kinds is.
        downloads: DOWNLOAD_PUSHES.some((t) => prefs.push[t]),
        shares: prefs.push.shares,
        groups: prefs.push.groups,
      })
      .where("user_id", "=", userId)
      .execute();
    return prefs;
  });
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
    .where(sql<boolean>`${topic} = ANY(${where === "bell" ? sql`bell_off` : sql`toast_off`})`)
    .execute();
  return new Set(rows.map((r) => r.user_id));
}
