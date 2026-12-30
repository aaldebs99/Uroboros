import {
  NOTICE_TOPICS,
  type NotificationPrefs,
  type NoticeTopic,
  PUSH_TOPICS,
  type PushTopic,
  TOAST_TOPICS,
  type ToastTopic,
} from "@uroboros/contract";

/** Notification choices with everything on but `off`. */
export function notificationPrefs(
  off: { bell?: NoticeTopic[]; push?: PushTopic[]; toast?: ToastTopic[] } = {},
): NotificationPrefs {
  const except = <T extends string>(topics: readonly T[], without: readonly T[] = []) =>
    Object.fromEntries(topics.map((t) => [t, !without.includes(t)])) as Record<T, boolean>;
  return {
    bell: except(NOTICE_TOPICS, off.bell),
    push: except(PUSH_TOPICS, off.push),
    toast: except(TOAST_TOPICS, off.toast),
  };
}
