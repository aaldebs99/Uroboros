import { NotificationPrefs, type NoticeTopic, type PushTopic } from "@uroboros/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getJson, putJson } from "./client";

const PATH = "/api/me/notifications";
const notificationKey = ["api", "me", "notifications"] as const;

/** Which kinds of notification the caller gets (docs/push.md#choosing). */
export function useNotificationPrefs() {
  return useQuery({
    queryKey: notificationKey,
    queryFn: ({ signal }) => getJson(PATH, NotificationPrefs, { signal }),
  });
}

/** One kind turned on or off, in the bell or on the devices. */
export type NotificationChange =
  | { where: "bell"; topic: NoticeTopic; on: boolean }
  | { where: "push"; topic: PushTopic; on: boolean };

const changed = (prefs: NotificationPrefs, c: NotificationChange): NotificationPrefs => ({
  ...prefs,
  [c.where]: { ...prefs[c.where], [c.topic]: c.on },
});

/**
 * Turns one kind on or off, shown at once. A save sends every choice, so they go one at a time and
 * each reads the choices as they stand when it goes: several quick ticks all stick, and one that
 * couldn't be saved is put back alone, `onFailed` saying why. (Not `mutate`'s own `onError`: that runs
 * for the latest of several alone.)
 */
export function useChangeNotification(onFailed: (error: unknown) => void) {
  const client = useQueryClient();
  const apply = (c: NotificationChange) => {
    client.setQueryData<NotificationPrefs>(notificationKey, (p) => p && changed(p, c));
  };
  return useMutation({
    mutationKey: notificationKey,
    scope: { id: "notifications" },
    mutationFn: async (c: NotificationChange) => {
      const now =
        client.getQueryData<NotificationPrefs>(notificationKey) ??
        (await getJson(PATH, NotificationPrefs));
      return putJson(PATH, NotificationPrefs, changed(now, c));
    },
    onMutate: async (c) => {
      await client.cancelQueries({ queryKey: notificationKey });
      apply(c);
    },
    onError: (error, c) => {
      apply({ ...c, on: !c.on });
      onFailed(error);
    },
    // The last of them asks what the server has, should another tab have changed something.
    onSettled: () =>
      client.isMutating({ mutationKey: notificationKey }) === 1
        ? client.invalidateQueries({ queryKey: notificationKey })
        : undefined,
  });
}
