import { z } from "@hono/zod-openapi";

/**
 * The notification list (docs/push.md#the-list-in-the-app), for the bell in the top bar: what the
 * server told a person, of the kinds they keep there (`NotificationPrefs`), pushed or not.
 */

/**
 * What a notice is about, for its icon in the bell. `streams`: a saved stream channel went live
 * (docs/streams.md#channels). What a person turns on and off is finer: `NoticeTopic`.
 */
export const NoticeKind = z
  .enum(["downloads", "shares", "subscriptions", "groups", "streams"])
  .openapi("NoticeKind");
export type NoticeKind = z.infer<typeof NoticeKind>;

/**
 * Every kind of notice a person can turn on or off (Settings › Notifications), in the order the
 * page lists them:
 *
 * - `finished`, `failed`: a pasted link's downloads; one with any failure is `failed`.
 * - `copies`: a copy or clip ready to save.
 * - `large_downloads`: one held for the person's OK.
 * - `recordings`: a live recording that stopped, or a broadcast that wasn't downloaded.
 * - `rate_limits`: a download, link or subtitles waiting out a site's rate limit.
 * - `new_videos`, `subscription_checks`: what a subscription found, and its checks failing.
 * - `live`, `stream_checks`: a saved stream channel going live, and its checks failing.
 * - `shares`, `groups`: something shared with the person, and being added to a group.
 */
export const NOTICE_TOPICS = [
  "finished",
  "failed",
  "copies",
  "large_downloads",
  "recordings",
  "rate_limits",
  "new_videos",
  "subscription_checks",
  "live",
  "stream_checks",
  "shares",
  "groups",
] as const;
export type NoticeTopic = (typeof NOTICE_TOPICS)[number];

/** The kinds that can be pushed. Not rate limits: each waiting video of a playlist files its own. */
export type PushTopic = Exclude<NoticeTopic, "rate_limits">;
export const PUSH_TOPICS: readonly PushTopic[] = NOTICE_TOPICS.filter((t) => t !== "rate_limits");

/**
 * What asks the person something, in a toast that stays on screen on every device of theirs until
 * they answer or dismiss it (docs/push.md#asking): `large_downloads`, and `cookies`, whether to try
 * a failed or waiting download with their own (docs/downloads.md "Cookies"), which is a toast alone.
 */
export const TOAST_TOPICS = ["large_downloads", "cookies"] as const;
export type ToastTopic = (typeof TOAST_TOPICS)[number];

export const Notice = z
  .object({
    id: z.uuid(),
    kind: NoticeKind,
    title: z.string(),
    /** More lines, such as the first few titles; null when the title says it all. */
    body: z.string().nullable(),
    /** Where it leads in the app, e.g. `/downloads`. */
    path: z.string(),
    createdAt: z.iso.datetime(),
    read: z.boolean(),
  })
  .openapi("Notice");
export type Notice = z.infer<typeof Notice>;

export const NoticeList = z
  .object({
    /** The newest 50. */
    notices: z.array(Notice),
    /** How many of all of them are unread. */
    unread: z.number().int().nonnegative(),
  })
  .openapi("NoticeList");
export type NoticeList = z.infer<typeof NoticeList>;

export const MarkNoticesReadBody = z
  .object({
    /** Marks the notices created at or before this time: the newest one the person saw. */
    upTo: z.iso.datetime(),
  })
  .openapi("MarkNoticesReadBody");
export type MarkNoticesReadBody = z.infer<typeof MarkNoticesReadBody>;
