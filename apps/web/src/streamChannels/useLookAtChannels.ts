import { useEffect } from "react";

import { refreshChannels } from "@/api/streamChannels";

/** How often a page still open and visible asks again. */
export const LOOK_EVERY_MS = 5 * 60_000;

/**
 * While a page showing saved stream channels is open (and `enabled`), asks for those never checked
 * in the background to be checked (docs/streams.md#channels): as it opens, every 5 minutes while
 * the tab is visible, and as the tab comes back into view. The server checks none checked in the
 * last 5 minutes, and the list refreshes as each check is done.
 */
export function useLookAtChannels(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const look = () => {
      if (document.visibilityState !== "visible") return;
      refreshChannels().catch(() => undefined);
    };
    look();
    const timer = setInterval(look, LOOK_EVERY_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [enabled]);
}
