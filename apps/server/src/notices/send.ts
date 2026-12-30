import type { NoticeKind, PushTopic } from "@uroboros/contract";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import type { NotifyJob } from "../downloads/queues.ts";
import type { JobQueue } from "../jobs/queues.ts";
import { getPrefs } from "../push/prefs.ts";
import type { Message } from "../push/pusher.ts";
import type { Urgency } from "../push/sender.ts";
import { enqueueNotice } from "../subscriptions/notices.ts";
import { dropNotice, fileNotice } from "./store.ts";

/** Each kind's icon in the bell. */
const KIND = {
  finished: "downloads",
  failed: "downloads",
  copies: "downloads",
  large_downloads: "downloads",
  recordings: "downloads",
  new_videos: "subscriptions",
  subscription_checks: "subscriptions",
  live: "streams",
  stream_checks: "streams",
  shares: "shares",
  groups: "groups",
} as const satisfies Record<PushTopic, NoticeKind>;

export interface NoticeDeps {
  db: Kysely<Database>;
  notify: JobQueue<NotifyJob>;
}

/** What to say, and the kind of notice it is, which the person may have turned off. */
export interface Saying {
  topic: PushTopic;
  message: Message;
  urgency: Urgency;
}

/**
 * Tells someone something (docs/push.md): files it in the list under their bell, which every open
 * tab hears of at once, and pushes it to their devices, each unless they turned its kind off there
 * (docs/push.md#choosing). `push: false` (a subscription's or a channel's own switch) stops the
 * push whatever they chose. `instead` is said where the notice's own kind is off and its isn't.
 * Returns whether the bell has it, one or the other.
 */
export async function sendNotice(
  deps: NoticeDeps,
  notice: Saying & { userId: string; push?: boolean; instead?: Saying },
): Promise<boolean> {
  const { userId, instead } = notice;
  const prefs = await getPrefs(deps.db, userId);
  const sayings: Saying[] = instead === undefined ? [notice] : [notice, instead];
  const listed = sayings.find((s) => prefs.bell[s.topic]);
  if (listed !== undefined) {
    await fileNotice(deps.db, userId, KIND[listed.topic], listed.message);
    await publishDownloadEvent(deps.db, { kind: "notice", userId });
  }
  const pushed = notice.push === false ? undefined : sayings.find((s) => prefs.push[s.topic]);
  if (pushed !== undefined) {
    await enqueueNotice(deps.notify, userId, pushed.message, pushed.urgency);
  }
  return listed !== undefined;
}

/** Takes the notice with `tag` out of the person's list: what it says is no longer so. */
export async function withdrawNotice(
  db: Kysely<Database>,
  userId: string,
  tag: string,
): Promise<void> {
  if (await dropNotice(db, userId, tag)) await publishDownloadEvent(db, { kind: "notice", userId });
}
