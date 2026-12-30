import type { TaskOutcome } from "@uroboros/contract";
import { noteTaskEvent, utcText as utc } from "../health/taskEvents.ts";
import type { WorkerDeps } from "../worker/deps.ts";
import type { Seen } from "./check.ts";
import type { ChannelRow } from "./store.ts";

/** How a saved stream channel's live check went, as Admin › Health's Events says it. */
export interface ChannelRun {
  outcome: TaskOutcome;
  summary: string;
  detail?: string;
}

const named = (title: string | null) => (title === null ? "" : `: ${title}`);

/** What a check saw, against what the channel showed before it. */
export function seenRun(ch: ChannelRow, seen: Seen): ChannelRun {
  const was = ch.live_state;
  switch (seen.state) {
    case "live":
      return was === "live" && ch.live_video_id === seen.videoId
        ? { outcome: "nothing", summary: `Still live${named(seen.title)}` }
        : { outcome: "did_something", summary: `Went live${named(seen.title)}` };
    case "upcoming": {
      const at = seen.releaseAt === null ? "" : ` for ${utc(seen.releaseAt)}`;
      return was === "upcoming" && ch.live_title === seen.title
        ? { outcome: "nothing", summary: `Still scheduled${at}${named(seen.title)}` }
        : { outcome: "did_something", summary: `Scheduled${at}${named(seen.title)}` };
    }
    case "offline":
      return was === "live"
        ? { outcome: "did_something", summary: "The broadcast ended" }
        : { outcome: "nothing", summary: "Not live" };
  }
}

/** Notes one live check's run for the channel's person. */
export function noteChannelCheck(
  deps: WorkerDeps,
  ch: ChannelRow,
  startedAt: number,
  run: ChannelRun,
): Promise<void> {
  return noteTaskEvent(deps, {
    task: "channel_check",
    ...run,
    startedAt,
    userId: ch.user_id,
    subject: ch.name,
    channelId: ch.id,
  });
}
