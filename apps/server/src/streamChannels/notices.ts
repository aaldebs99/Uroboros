import type { Message } from "../push/pusher.ts";

/**
 * What a person hears of their saved stream channels (docs/streams.md#channels): one went live,
 * tapped to watch it, or its checks keep failing. Each channel's notice replaces its last.
 */

/** Background checks failed in a row before the person is told, once per streak. */
export const FAILING_AFTER = 3;

interface Named {
  id: string;
  name: string;
}

/** "<name> is live", its broadcast's title below; a tap starts watching it. */
export function liveNotice(ch: Named, title: string | null): Message {
  return {
    title: `${ch.name} is live`,
    ...(title === null ? {} : { body: title }),
    path: `/streams/${ch.id}/watch`,
    tag: `stream-channel-${ch.id}`,
  };
}

export function failingNotice(ch: Named, message: string): Message {
  return {
    title: `${ch.name}: live checks are failing`,
    body: message,
    path: "/streams",
    tag: `stream-channel-failing-${ch.id}`,
  };
}
