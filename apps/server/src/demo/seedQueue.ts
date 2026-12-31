import type { Insertable, Kysely } from "kysely";
import type { Database, DownloadsTable } from "../db/schema.ts";
import { fetchKey } from "../downloads/fetchKey.ts";
import { argsOf } from "../downloads/profiles.ts";
import { siteOf } from "../downloads/rateLimits.ts";
import {
  CHANNELS,
  DEMO_NOW,
  PREVIEW_PLAYLIST,
  QUEUE_ONLY,
  VIDEOS,
  channelOf,
  daysBefore,
} from "./catalog.ts";
import { type SeededLibrary, builtInProfiles, watchUrlOf } from "./seedLibrary.ts";
import type { DemoAssets } from "./seedTypes.ts";

const GIB = 1024 ** 3;
const minutesFrom = (at: Date, minutes: number) => new Date(at.getTime() + minutes * 60_000);

type DownloadRow = Insertable<DownloadsTable>;

/**
 * The admin's downloads in every state the queue shows. Nothing active is dispatched, so the
 * running server's reconcile and dispatch leave them all where they are (docs/downloads.md).
 */
export async function seedDownloads(
  db: Kysely<Database>,
  adminId: string,
  library: SeededLibrary,
): Promise<void> {
  const profile = (await builtInProfiles(db)).video;
  const base = (id: string, title: string): DownloadRow => ({
    user_id: adminId,
    profile_id: profile.id,
    profile_revision: profile.revision,
    args: JSON.stringify(argsOf(profile)),
    extractor: "youtube",
    video_id: id,
    url: watchUrlOf(id),
    title,
    fetch_key: fetchKey("youtube", id, profile.id, profile.revision),
  });
  const recent = [...VIDEOS]
    .filter((v) => channelOf(v.channelId).kind === "video")
    .sort((a, b) => a.addedDaysAgo - b.addedDaysAgo)
    .slice(0, 6);
  const rows: DownloadRow[] = recent.map((v, i) => ({
    ...base(v.id, v.title),
    state: "done",
    rendition_id: library.get(v.id)?.renditionId ?? null,
    created_at: daysBefore(v.addedDaysAgo, 1),
    started_at: daysBefore(v.addedDaysAgo, 1),
    finished_at: minutesFrom(daysBefore(v.addedDaysAgo, 1), 4 + i),
  }));
  const q = QUEUE_ONLY;
  rows.push(
    {
      ...base(q.running.id, q.running.title),
      state: "running",
      created_at: daysBefore(0, 0.1),
      started_at: daysBefore(0, 0.05),
    },
    ...q.queued.map((v, i) => ({
      ...base(v.id, v.title),
      state: "queued" as const,
      created_at: minutesFrom(DEMO_NOW, -2 + i),
    })),
    {
      ...base(q.rateLimited.id, q.rateLimited.title),
      state: "queued",
      error_kind: "rate_limited",
      error_message: "YouTube is limiting requests from this server",
      retry_at: minutesFrom(DEMO_NOW, 25),
      created_at: daysBefore(0, 1),
    },
    {
      ...base(q.held.id, q.held.title),
      state: "queued",
      size_held_bytes: 41 * GIB,
      size_held_at: daysBefore(0, 2),
      // Its toast dismissed since: Downloads asks, but no toast covers every page's screenshot.
      size_toast_dismissed_at: daysBefore(0, 1),
      created_at: daysBefore(0, 2),
    },
    {
      ...base(q.failed.id, q.failed.title),
      state: "failed",
      error_kind: "private",
      error_message: "This video is private",
      stderr_tail: [
        `ERROR: [youtube] ${q.failed.id}: Private video. Sign in if you've been granted access to this video`,
      ],
      attempts: 1,
      created_at: daysBefore(0, 5),
      started_at: daysBefore(0, 5),
      finished_at: daysBefore(0, 5),
    },
  );
  await db.insertInto("downloads").values(rows).execute();
  // The running download's progress, as its fetch would report it.
  await db
    .insertInto("download_progress")
    .values({
      fetch_key: fetchKey("youtube", q.running.id, profile.id, profile.revision),
      progress: JSON.stringify({
        phase: "downloading",
        percent: 62.4,
        downloadedBytes: 181_600_000,
        totalBytes: 291_000_000,
        speed: 8_400_000,
        eta: 13,
      }),
      expires_at: minutesFrom(new Date(), 24 * 60),
    })
    .execute();
}

/** A pasted playlist link, probed and waiting for the admin to pick its videos; answers its id. */
export async function seedRequest(
  db: Kysely<Database>,
  adminId: string,
  assets: DemoAssets,
): Promise<string> {
  const profile = (await builtInProfiles(db)).video;
  const p = PREVIEW_PLAYLIST;
  const url = `https://www.youtube.com/playlist?list=${p.id}`;
  const entries = p.entries.map((e) => ({
    id: e.id,
    extractor: "youtube",
    url: watchUrlOf(e.id),
    title: e.title,
    duration: e.duration,
    uploader: channelOf(p.channelId).name,
    thumbnailUrl: assets.previewThumbnails.get(e.id) ?? null,
  }));
  const row = await db
    .insertInto("download_requests")
    .values({
      user_id: adminId,
      url,
      profile_id: profile.id,
      intent: "download",
      state: "choosing",
      kind: "playlist",
      title: p.title,
      entries: JSON.stringify([{ name: p.title, url, ticked: true, truncated: false, entries }]),
      source_extractor: "youtube",
      source_id: p.id,
      // Two left out, so the picker shows a choice being made.
      selected: entries.slice(0, 5).map((e) => e.id),
      created_at: minutesFrom(DEMO_NOW, -4),
      // A day, as a probe holds it. The server checks this against its own clock, which DEMO_NOW
      // (16:00 that day) never runs a day ahead of.
      expires_at: minutesFrom(DEMO_NOW, 24 * 60),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

/**
 * The admin's subscriptions, none due: with no `next_check_at` the leader never checks them
 * (docs/automation.md). Answers Orbital Notes' id.
 */
export async function seedSubscriptions(
  db: Kysely<Database>,
  adminId: string,
  library: SeededLibrary,
): Promise<string> {
  const profiles = await builtInProfiles(db);
  const ids = new Map<string, string>();
  for (const [i, channel] of CHANNELS.entries()) {
    const url = `https://www.youtube.com/channel/${channel.id}`;
    const tab = (name: string, path: string) => ({ name, url: `${url}/${path}` });
    const row = await db
      .insertInto("subscriptions")
      .values({
        user_id: adminId,
        kind: "channel",
        extractor: "youtube",
        source_id: channel.id,
        title: channel.name,
        url,
        feeds: JSON.stringify([tab("Videos", "videos")]),
        tabs: JSON.stringify([
          tab("Videos", "videos"),
          tab("Shorts", "shorts"),
          tab("Live", "streams"),
        ]),
        profile_id: profiles[channel.kind].id,
        interval_minutes: channel.kind === "video" ? 360 : 1440,
        enabled: channel.name !== "Trailhead Diaries",
        next_check_at: null,
        backfill: "none",
        exclude_shorts: true,
        last_checked_at: daysBefore(0, 1 + i),
        created_at: daysBefore(45 + i * 7),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    ids.set(channel.id, row.id);
    await seedItems(db, adminId, library, channel.id, row.id);
  }
  const orbital = ids.get(CHANNELS[0]?.id ?? "");
  if (orbital === undefined) throw new Error("no Orbital Notes subscription");
  return orbital;
}

/** What a subscription's checks found: its channel's videos, plus a filtered short. */
async function seedItems(
  db: Kysely<Database>,
  adminId: string,
  library: SeededLibrary,
  channelId: string,
  subscriptionId: string,
): Promise<void> {
  const videos = VIDEOS.filter((v) => v.channelId === channelId);
  const done = await db
    .selectFrom("downloads")
    .select(["id", "video_id"])
    .where("user_id", "=", adminId)
    .where("state", "=", "done")
    .execute();
  const items = videos.map((v) => {
    const download = done.find((d) => d.video_id === v.id);
    return {
      subscription_id: subscriptionId,
      extractor: "youtube",
      video_id: v.id,
      title: v.title,
      url: watchUrlOf(v.id),
      seen_at: daysBefore(v.uploadedDaysAgo),
      outcome: download === undefined ? ("existing" as const) : ("queued" as const),
      download_id: download?.id ?? null,
    };
  });
  const short = `${channelId.slice(2, 8)}Shrt`.padEnd(11, "x").slice(0, 11);
  items.push({
    subscription_id: subscriptionId,
    extractor: "youtube",
    video_id: short,
    title: `${channelOf(channelId).name} in 60 Seconds`,
    url: `https://www.youtube.com/shorts/${short}`,
    seen_at: daysBefore(1),
    outcome: "existing",
    download_id: null,
  });
  await db
    .insertInto("subscription_items")
    .values(
      items.map((i) => (i.video_id === short ? { ...i, outcome: "filtered", reason: "short" } : i)),
    )
    .execute();
  for (const v of videos) {
    const entry = library.get(v.id)?.entries.get(adminId);
    if (entry !== undefined) {
      await db
        .updateTable("library_entries")
        .set({ subscription_id: subscriptionId })
        .where("id", "=", entry)
        .execute();
    }
  }
}

/**
 * YouTube's rate limit on the downloads, for Admin › Health: a cooldown still running and the
 * week's events. Both are checked against the server's real clock, so they are dated from it.
 */
export async function seedRateLimits(db: Kysely<Database>): Promise<void> {
  const now = new Date();
  const q = QUEUE_ONLY.rateLimited;
  const site = siteOf(watchUrlOf(q.id));
  await db
    .insertInto("site_cooldowns")
    .values({ site, scope: "site", until: minutesFrom(now, 25), strikes: 2 })
    .execute();
  const event = (
    minutesAgo: number,
    source: "download" | "subscription" | "preview",
    what: { title: string; url: string },
    strikes: number,
    untilMinutes: number,
  ) => ({
    at: minutesFrom(now, -minutesAgo),
    site,
    scope: "site" as const,
    source,
    message: "HTTP Error 429: Too Many Requests",
    ...what,
    until: minutesFrom(now, untilMinutes),
    hinted: false,
    strikes,
  });
  const video = (id: string, title: string) => ({ title, url: watchUrlOf(id) });
  const pixel = channelOf("UCp1xPixelWorkshop77Hn3d");
  await db
    .insertInto("rate_limit_events")
    .values([
      event(38, "download", video(q.id, q.title), 2, 25),
      event(
        55,
        "subscription",
        { title: pixel.name, url: `https://www.youtube.com/channel/${pixel.id}/videos` },
        1,
        -40,
      ),
      event(
        60 * 27,
        "download",
        video("m4rsD3lt4xx", "Mars Had Rivers. Here's the Proof"),
        1,
        -60 * 27 + 15,
      ),
      event(
        60 * 75,
        "preview",
        video("s4tUrnR1ngs", "Saturn's Rings Are Younger Than the Dinosaurs"),
        1,
        -60 * 75 + 15,
      ),
    ])
    .execute();
}
