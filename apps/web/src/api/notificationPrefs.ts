import {
  NotificationPrefs,
  type NoticeTopic,
  type PushTopic,
  type ToastTopic,
} from "@uroboros/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getJson, patchJson } from "./client";
import { downloadKeys } from "./downloads";

const PATH = "/api/me/notifications";
const notificationKey = ["api", "me", "notifications"] as const;

/** Which kinds of notification the caller gets (docs/push.md#choosing). */
export function useNotificationPrefs() {
  return useQuery({
    queryKey: notificationKey,
    queryFn: ({ signal }) => getJson(PATH, NotificationPrefs, { signal }),
  });
}

/** One kind turned on or off, in the bell, on the devices or as a toast that asks. */
export type NotificationChange =
  | { where: "bell"; topic: NoticeTopic; on: boolean }
  | { where: "push"; topic: PushTopic; on: boolean }
  | { where: "toast"; topic: ToastTopic; on: boolean };

const changed = (prefs: NotificationPrefs, c: NotificationChange): NotificationPrefs => ({
  ...prefs,
  [c.where]: { ...prefs[c.where], [c.topic]: c.on },
});

/**
 * Turns one kind on or off, shown at once. Only the change is sent, so it undoes nothing another
 * device chose since this page last asked; the answer brings those in. One that couldn't be saved
 * is put back alone, `onFailed` saying why. (Not `mutate`'s own `onError`: that runs for the latest
 * of several alone.)
 */
export function useChangeNotification(onFailed: (error: unknown) => void) {
  const client = useQueryClient();
  const apply = (c: NotificationChange) => {
    client.setQueryData<NotificationPrefs>(notificationKey, (p) => p && changed(p, c));
  };
  return useMutation({
    mutationKey: notificationKey,
    // One at a time, so quick ticks of one box end as the last of them says.
    scope: { id: "notifications" },
    mutationFn: (c: NotificationChange) =>
      patchJson(PATH, NotificationPrefs, { [c.where]: { [c.topic]: c.on } }),
    onMutate: async (c) => {
      await client.cancelQueries({ queryKey: notificationKey });
      apply(c);
    },
    onError: (error, c) => {
      apply({ ...c, on: !c.on });
      onFailed(error);
    },
    onSuccess: (prefs, c) => {
      // Not while others still wait to be saved: the answer hasn't heard of those.
      if (client.isMutating({ mutationKey: notificationKey }) === 1) {
        client.setQueryData(notificationKey, prefs);
      }
      // What asks in a toast is the server's to say.
      if (c.where === "toast") void client.invalidateQueries({ queryKey: downloadKeys.active });
    },
  });
}
