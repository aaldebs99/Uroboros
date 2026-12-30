import type { ProbeResult } from "@uroboros/ytdlp";
import { sql, type Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { toDownloadError } from "../downloads/errors.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import {
  activeCooldown,
  clearRateLimit,
  isRateLimit,
  noteRateLimit,
  requeueDelay,
  siteOf,
} from "../downloads/rateLimits.ts";
import { RequeueError } from "../jobs/errors.ts";
import { type NoticeDeps, sendNotice } from "../notices/send.ts";
import { broadcastTitle } from "../streams/liveTitle.ts";
import { isOffline } from "../streams/offline.ts";
import type { WorkerDeps } from "../worker/deps.ts";
import { askStream } from "../worker/streamAsk.ts";
import { noteChannelCheck, seenRun } from "./checkEvent.ts";
import type { LiveCheckJob } from "./due.ts";
import { channelOf } from "./identity.ts";
import { FAILING_AFTER, failingNotice, liveNotice } from "./notices.ts";
import type { ChannelRow } from "./store.ts";
import { type FetchImage, keepThumbnail, type Showing } from "./thumbnail.ts";

/**
 * A saved stream channel's live check (docs/streams.md#channels), the `live` queue's job: yt-dlp
 * asked about its live link with its person's logins, what it says recorded, and the person told
 * once per broadcast when it went live.
 */

/** What a check saw of a channel. */
export type Seen =
  | { state: "offline" }
  | { state: "live"; videoId: string; title: string | null; thumbnailUrl: string | null }
  | {
      state: "upcoming";
      releaseAt: Date | null;
      title: string | null;
      thumbnailUrl: string | null;
    };

/** yt-dlp's answer: live, scheduled, or not live (a past broadcast, a video, a list). */
export function seenOf(info: ProbeResult): Seen {
  if (info.kind !== "video") return { state: "offline" };
  const facts = { title: broadcastTitle(info), thumbnailUrl: info.thumbnail };
  if (info.liveStatus === "is_live") return { state: "live", videoId: info.id, ...facts };
  if (info.liveStatus === "is_upcoming") {
    const releaseAt = info.timestamp === null ? null : new Date(info.timestamp * 1000);
    return { state: "upcoming", releaseAt, ...facts };
  }
  return { state: "offline" };
}

const noticeDeps = (deps: WorkerDeps): NoticeDeps => ({ db: deps.db, notify: deps.queues.notify });

/**
 * Takes the right to tell the person of this broadcast: only once, and only as the channel goes
 * live (a broadcast that reconnects, or YouTube's /live moving between two at once, says nothing).
 */
async function claimNotice(db: Kysely<Database>, id: string, videoId: string): Promise<boolean> {
  const row = await db
    .updateTable("stream_channels")
    .set({ notified_video_id: videoId })
    .where("id", "=", id)
    .where("live_state", "<>", "live")
    .where(sql<boolean>`notified_video_id IS DISTINCT FROM ${videoId}`)
    .returning("id")
    .executeTakeFirst();
  return row !== undefined;
}

/** Whether the channel's list shows anything new. */
const changed = (ch: ChannelRow, seen: Seen) =>
  ch.live_state !== seen.state ||
  ch.failures > 0 ||
  (seen.state !== "offline" && ch.live_title !== seen.title);

/** Records what the check saw, and tells the person when it went live. */
async function recordSeen(deps: WorkerDeps, ch: ChannelRow, seen: Seen): Promise<void> {
  const live = seen.state === "live" ? seen : null;
  const told = live !== null && (await claimNotice(deps.db, ch.id, live.videoId));
  const sameBroadcast =
    live !== null && ch.live_state === "live" && ch.live_video_id === live.videoId;
  await deps.db
    .updateTable("stream_channels")
    .set({
      live_state: seen.state,
      live_video_id: live?.videoId ?? null,
      live_title: seen.state === "offline" ? null : seen.title,
      live_thumbnail_url: seen.state === "offline" ? null : seen.thumbnailUrl,
      live_since: live === null ? null : sameBroadcast ? ch.live_since : sql<Date>`now()`,
      release_at: seen.state === "upcoming" ? seen.releaseAt : null,
      last_checked_at: sql<Date>`now()`,
      failures: 0,
      last_error_message: null,
    })
    .where("id", "=", ch.id)
    .execute();
  // A channel never checked in the background says nothing: it is checked as its person looks.
  if (told && ch.check_minutes !== null) {
    await sendNotice(noticeDeps(deps), {
      userId: ch.user_id,
      topic: "live",
      message: liveNotice(ch, live.title),
      urgency: "high",
      push: ch.notify,
    });
  }
}

/** The broadcast a check saw, for its thumbnail; none while it is offline. */
function showingOf(seen: Seen, info: ProbeResult | null): Showing | null {
  if (seen.state === "offline" || info?.kind !== "video") return null;
  return { live: seen.state === "live", info };
}

/** A check that failed: counted, and the person told once a streak reaches FAILING_AFTER. */
async function recordFailure(
  deps: WorkerDeps,
  ch: ChannelRow,
  err: unknown,
  startedAt: number,
): Promise<void> {
  const { message } = toDownloadError(err);
  await noteChannelCheck(deps, ch, startedAt, {
    outcome: "failed",
    summary: "The live check failed",
    detail: message,
  });
  const row = await deps.db
    .updateTable("stream_channels")
    .set({
      failures: sql<number>`failures + 1`,
      last_error_message: message,
      last_checked_at: sql<Date>`now()`,
    })
    .where("id", "=", ch.id)
    .returning("failures")
    .executeTakeFirst();
  if (row?.failures === FAILING_AFTER && ch.check_minutes !== null) {
    await sendNotice(noticeDeps(deps), {
      userId: ch.user_id,
      topic: "stream_checks",
      message: failingNotice(ch, message),
      urgency: "high",
      push: ch.notify,
    });
  }
  await publishDownloadEvent(deps.db, { kind: "streamChannels", userId: ch.user_id });
}

const STAND_IN = /^youtube:(?:@|c\/|user\/)/;

/**
 * A YouTube channel saved by its handle (or an old name) is known by its lasting channel id once a
 * check's answer names it, the handle kept as another key; unless the person saved that id too.
 */
async function learnChannelId(db: Kysely<Database>, ch: ChannelRow, info: ProbeResult) {
  if (!STAND_IN.test(ch.channel_key) || info.kind !== "video") return;
  const found = channelOf(info, ch.live_url);
  if (found === null || STAND_IN.test(found.key)) return;
  const aliases = [...new Set([...ch.aliases, ...found.aliases, ch.channel_key])];
  await db
    .updateTable("stream_channels as c")
    .set({ channel_key: found.key, aliases, live_url: found.liveUrl })
    .where("c.id", "=", ch.id)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("stream_channels as o")
            .select("o.id")
            .where("o.user_id", "=", ch.user_id)
            .where("o.channel_key", "=", found.key),
        ),
      ),
    )
    .execute();
}

/**
 * The site rate-limited the check: its cooldown is recorded and the check waits it out (throws),
 * counting no failure.
 */
async function waitOutLimit(
  deps: WorkerDeps,
  ch: ChannelRow,
  site: string,
  err: unknown,
  startedAt: number,
) {
  if (!isRateLimit(err)) return;
  const until = await noteRateLimit(deps.db, site, "site", err.retryAfterMs, {
    source: "live_check",
    message: err.message,
    url: ch.live_url,
    title: ch.name,
  });
  deps.logger.info({ channelId: ch.id, until }, "site rate-limited a live check");
  await noteChannelCheck(deps, ch, startedAt, {
    outcome: "failed",
    summary: `${site} rate-limited the check: it runs again once the site's cooldown ends`,
    detail: err.message,
  });
  throw new RequeueError(requeueDelay(until), { cause: err });
}

/**
 * The `live` queue's `check` job. A site cooling down isn't asked: the check waits (throws). What
 * it saw is recorded, its thumbnail kept (`fetchImage` fetches it), and the person's list nudged
 * when either changed.
 */
export function liveCheckProcessor(deps: WorkerDeps, fetchImage?: FetchImage) {
  return async (job: { data: LiveCheckJob }): Promise<void> => {
    const ch = await deps.db
      .selectFrom("stream_channels")
      .selectAll()
      .where("id", "=", job.data.channelId)
      .executeTakeFirst();
    if (ch === undefined) return;
    const site = siteOf(ch.live_url);
    const until = await activeCooldown(deps.db, site, "site");
    if (until !== null) throw new RequeueError(requeueDelay(until));
    const startedAt = Date.now();
    let info: ProbeResult | null;
    try {
      // The best H.264 there is: a live check needs only to know whether it is live.
      const asked = { userId: ch.user_id, url: ch.live_url, quality: "best" as const };
      ({ info } = await askStream(deps, { ...asked, log: { channelId: ch.id }, quiet: true }, [
        "h264",
      ]));
    } catch (err) {
      await waitOutLimit(deps, ch, site, err, startedAt);
      if (!isOffline(err)) {
        await recordFailure(deps, ch, err, startedAt);
        return;
      }
      info = null;
    }
    await clearRateLimit(deps.db, site, "site");
    if (info !== null) await learnChannelId(deps.db, ch, info);
    const seen: Seen = info === null ? { state: "offline" } : seenOf(info);
    await recordSeen(deps, ch, seen);
    await noteChannelCheck(deps, ch, startedAt, seenRun(ch, seen));
    const newImage = await keepThumbnail(deps, ch, showingOf(seen, info), fetchImage);
    if (changed(ch, seen) || newImage) {
      await publishDownloadEvent(deps.db, { kind: "streamChannels", userId: ch.user_id });
    }
  };
}
