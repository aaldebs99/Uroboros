import type { StreamChannel } from "@uroboros/contract";

import type { BadgeTone } from "@/components/ui/badge";
import { relativeTime } from "@/subscriptions/format";

import { rateLabel } from "./checkRate";

/** How a saved stream channel's row says what it is (docs/streams.md#channels). Pure. */

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The badge for what its last check saw; none before the first. */
export function liveBadge(live: StreamChannel["live"]): { tone: BadgeTone; label: string } | null {
  switch (live.state) {
    case "live":
      return { tone: "success", label: "LIVE" };
    case "upcoming":
      return {
        tone: "warning",
        label:
          live.releaseAt === null ? "Scheduled" : `Starts ${when.format(new Date(live.releaseAt))}`,
      };
    case "offline":
      return { tone: "muted", label: "Offline" };
    case "unknown":
      return null;
  }
}

/** The site, then how often it is checked and when it last was ("Twitch · every 5 minutes · checked 2 minutes ago"). */
export function checksLine(ch: StreamChannel, now = Date.now()): string {
  const site = SITE_NAMES[ch.site] ?? ch.site;
  const rate =
    ch.checkMinutes === null ? "never checked by itself" : rateLabel(ch.checkMinutes).toLowerCase();
  const checked =
    ch.live.checkedAt === null
      ? "not checked yet"
      : `checked ${relativeTime(ch.live.checkedAt, now)}`;
  return `${site} · ${rate} · ${checked}`;
}

const SITE_NAMES: Record<string, string> = { twitch: "Twitch", youtube: "YouTube", kick: "Kick" };
