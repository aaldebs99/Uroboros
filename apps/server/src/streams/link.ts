import type { StreamErrorKind, StreamQuality, TwitchAdsSettings } from "@uroboros/contract";
import type { ProbeResult } from "@uroboros/ytdlp";
import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "../db/schema.ts";
import type { StreamMode } from "../db/streamsSchema.ts";
import { relayProxiesFor } from "../twitchAds/applies.ts";
import { liveStreamKey, onDemandStreamKey } from "./keys.ts";
import { broadcastTitle } from "./liveTitle.ts";
import { type Offers, offersOf, resolvedQuality } from "./offers.ts";
import type { StreamPlan } from "./plan.ts";

/** Linking people's views to pulls (docs/streams.md), and settling views that never get one. */

/** States whose stream still holds its key: a live stream that ended is watched for its replay. */
export const ACTIVE_STREAM = ["queued", "starting", "running", "ended"] as const;
/** Tries before giving up when the stream under a key keeps stopping as a view links to it. */
const LINK_TRIES = 3;

export interface NewStream {
  key: string;
  mode: StreamMode;
  quality: StreamQuality;
  url: string;
  extractor: string;
  videoId: string;
  title: string | null;
  channel: string | null;
  thumbnailUrl: string | null;
  duration: number | null;
  /** The probe's video info without its formats: what saving the stream will file. */
  info: unknown;
  plan: StreamPlan;
  /** What the source offers, for the player's Quality menu and its switches. */
  offers: Offers;
  startedBy: string;
  /** An ad-free Twitch pull's proxy servers, its starter's (docs/streams.md "Twitch ads"); else null. */
  adRelayProxies: string[] | null;
  /** Where its first run starts, in seconds: 0, or where a video on demand is gone on with. */
  from: number;
}

/** A pull a probe found, before a view links it: a checked link keeps it (stream_checks.pending). */
export type PendingStream = Omit<NewStream, "key" | "startedBy" | "adRelayProxies" | "from">;

type Video = Extract<ProbeResult, { kind: "video" }>;

/**
 * The pull a probe of `url` found at `asked`: its facts, how it runs, what the source offers, and
 * the quality it plays (the height the best available came to).
 */
export function pendingStream(
  info: Video,
  mode: StreamMode,
  plan: StreamPlan,
  asked: StreamQuality,
  url: string,
): PendingStream {
  // The formats (and captions) carry signed URLs that expire: Save needs none of them.
  const { formats, subtitles: _subs, automaticCaptions: _captions, ...kept } = info;
  return {
    mode,
    quality: resolvedQuality(asked, plan),
    url: info.url ?? url,
    extractor: info.extractor ?? "generic",
    videoId: info.id,
    title: broadcastTitle(info),
    channel: info.channel ?? info.uploader,
    thumbnailUrl: info.thumbnail,
    duration: mode === "on_demand" ? info.duration : null,
    info: kept,
    plan,
    offers: offersOf(formats, mode),
  };
}

/** `at`, kept inside a video of `duration` seconds: a second before its end at most. */
export const insideOf = (duration: number | null, at: number): number =>
  duration === null ? at : Math.min(at, Math.max(0, duration - 1));

/**
 * The pull for the view that links it: a live stream's key is shared by everyone watching it at
 * its quality (the height it plays), a video on demand's is the view's own. A Twitch live stream
 * whose person skips its ads (`twitchAds`, theirs) is the ad-free pull, made with their proxies.
 * A video on demand starts at `from`, kept inside it; a live stream at live whatever it says.
 */
export function streamFor(
  p: PendingStream,
  view: { id: string; userId: string },
  twitchAds: TwitchAdsSettings,
  from = 0,
): NewStream {
  const adRelayProxies = relayProxiesFor(p, twitchAds);
  return {
    ...p,
    key:
      p.mode === "live"
        ? liveStreamKey(p.extractor, p.videoId, p.quality, adRelayProxies !== null)
        : onDemandStreamKey(view.id),
    startedBy: view.userId,
    adRelayProxies,
    from: p.mode === "live" ? 0 : insideOf(p.duration, from),
  };
}

/**
 * The active stream under `s`'s key, made from `s` when there is none, and held; null when the one
 * that held the key stopped meanwhile.
 */
export async function activeStreamFor(
  tx: Transaction<Database>,
  s: NewStream,
): Promise<{ id: string; quality: StreamQuality } | null> {
  await tx
    .insertInto("streams")
    .values({
      stream_key: s.key,
      mode: s.mode,
      quality: s.quality,
      url: s.url,
      extractor: s.extractor,
      video_id: s.videoId,
      title: s.title,
      channel: s.channel,
      thumbnail_url: s.thumbnailUrl,
      duration: s.duration,
      info: JSON.stringify(s.info),
      plan: JSON.stringify(s.plan),
      offers: JSON.stringify(s.offers),
      started_by: s.startedBy,
      ad_relay_proxies: s.adRelayProxies,
      wanted_from: s.from,
    })
    .onConflict((oc) => oc.column("stream_key").where("state", "in", ACTIVE_STREAM).doNothing())
    .execute();
  const row = await tx
    .selectFrom("streams")
    .select(["id", "quality"])
    .where("stream_key", "=", s.key)
    .where("state", "in", ACTIVE_STREAM)
    .forUpdate()
    .executeTakeFirst();
  return row ?? null;
}

/**
 * Links the view to the active stream under the stream's key, making it when there is none, and
 * returns its id. The stream's row is held while the view links, so a pull that stops for want of
 * viewers (it holds the row too) either sees this view or is over before it: then a new pull.
 */
export async function linkToStream(db: Kysely<Database>, viewId: string, s: NewStream) {
  for (let i = 0; i < LINK_TRIES; i++) {
    const linked = await db.transaction().execute(async (tx) => {
      const row = await activeStreamFor(tx, s);
      if (row === null) return null;
      await tx
        .updateTable("stream_views")
        .set({
          state: "linked",
          stream_id: row.id,
          quality: row.quality,
          title: s.title,
          thumbnail_url: s.thumbnailUrl,
        })
        .where("id", "=", viewId)
        .execute();
      return row.id;
    });
    if (linked !== null) return linked;
  }
  throw new Error(`the stream ${s.key} kept stopping as a view linked to it`);
}

/** Whether the view is still watched: its page asks about it. */
export async function viewAlive(db: Kysely<Database>, viewId: string): Promise<boolean> {
  const row = await db
    .selectFrom("stream_view_live")
    .select("view_id")
    .where("view_id", "=", viewId)
    .where("alive_until", ">", sql<Date>`now()`)
    .executeTakeFirst();
  return row !== undefined;
}

export async function failView(
  db: Kysely<Database>,
  viewId: string,
  failure: { kind: StreamErrorKind; message: string; stderrTail?: string[] },
): Promise<void> {
  await db
    .updateTable("stream_views")
    .set({
      state: "failed",
      error_kind: failure.kind,
      error_message: failure.message,
      stderr_tail: failure.stderrTail ?? [],
      stopped_at: new Date(),
    })
    .where("id", "=", viewId)
    .execute();
}

export async function stopView(db: Kysely<Database>, viewId: string): Promise<void> {
  await db
    .updateTable("stream_views")
    .set({ state: "stopped", stopped_at: new Date() })
    .where("id", "=", viewId)
    .execute();
}

/** A scheduled stream: the page shows when it starts while the probe asks again. */
export async function markUpcoming(
  db: Kysely<Database>,
  viewId: string,
  o: { releaseAt: Date | null; title: string | null; thumbnailUrl: string | null },
): Promise<void> {
  await db
    .updateTable("stream_views")
    .set({
      state: "upcoming",
      release_at: o.releaseAt,
      title: o.title,
      thumbnail_url: o.thumbnailUrl,
    })
    .where("id", "=", viewId)
    .execute();
}
