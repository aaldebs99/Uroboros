/**
 * Google's WebSub hub, which YouTube publishes each channel's feed to
 * (docs/automation.md#watching-for-new-videos): Uroboros asks it to subscribe a callback to a
 * channel's topic; it verifies the callback (a GET echoing its challenge), then POSTs the feed's
 * entry, signed with our secret, for each new or edited video. Open to anyone: no key or login.
 */

export const HUB = "https://pubsubhubbub.appspot.com/subscribe";
/** The lease asked for, 10 days; the hub may give less, and says so when it verifies. */
export const LEASE_S = 864_000;
const HUB_MS = 10_000;

/** A channel's topic: its feed, as YouTube publishes it to the hub. */
export const topicOf = (channelId: string): string =>
  `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${channelId}`;

/** The callback a topic's row is reached at. */
export const callbackOf = (publicBaseUrl: string, token: string): string =>
  `${publicBaseUrl}/api/public/websub/${token}`;

/** `fetch`, or a stand-in for it in tests. */
export type FetchHub = (url: string, init: RequestInit) => Promise<Response>;

export interface HubAsk {
  mode: "subscribe" | "unsubscribe";
  channelId: string;
  callback: string;
  /** What the hub signs notifications with; a subscribe sends it. */
  secret: string;
}

/**
 * Asks the hub to subscribe or unsubscribe, verifying asynchronously (it calls the callback
 * later); why it failed, or null once the hub accepted (202, or 204 when it verified at once).
 */
export async function askHub(ask: HubAsk, fetchImpl: FetchHub = fetch): Promise<string | null> {
  const form = new URLSearchParams({
    "hub.mode": ask.mode,
    "hub.topic": topicOf(ask.channelId),
    "hub.callback": ask.callback,
    "hub.verify": "async",
  });
  if (ask.mode === "subscribe") {
    form.set("hub.secret", ask.secret);
    form.set("hub.lease_seconds", String(LEASE_S));
  }
  try {
    const res = await fetchImpl(HUB, {
      method: "POST",
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(HUB_MS),
    });
    await res.body?.cancel();
    return res.status === 202 || res.status === 204
      ? null
      : `the hub answered ${String(res.status)}`;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
