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

/** The site's name ("Twitch"), or its host for another site. */
const siteName = (site: string) => SITE_NAMES[site] ?? site;

/** The site, then how often it is checked and when it last was ("Twitch · every 5 minutes · checked 2 minutes ago"). */
export function checksLine(ch: StreamChannel, now = Date.now()): string {
  const site = siteName(ch.site);
  const rate =
    ch.checkMinutes === null ? "never checked by itself" : rateLabel(ch.checkMinutes).toLowerCase();
  const checked =
    ch.live.checkedAt === null
      ? "not checked yet"
      : `checked ${relativeTime(ch.live.checkedAt, now)}`;
  return `${site} · ${rate} · ${checked}`;
}

const SITE_NAMES: Record<string, string> = { twitch: "Twitch", youtube: "YouTube", kick: "Kick" };

/** A live channel's line in the Library: the site, then since when ("Twitch · started 1 hour ago"). */
export function liveLine(ch: StreamChannel, now = Date.now()): string {
  const site = siteName(ch.site);
  return ch.live.since === null
    ? `${site} · live`
    : `${site} · started ${relativeTime(ch.live.since, now)}`;
}
