import { linkSite } from "@uroboros/contract/cookies";
import { DownloadErrorKind, type Download, type DownloadVideo } from "@uroboros/contract";
import { sql, type Kysely, type Selectable } from "kysely";
import type { Database, DownloadsTable } from "../db/schema.ts";
import { channelKey } from "../library/channelKey.ts";
import { eff } from "../library/edits.ts";
import { hiddenChannelsOf } from "../library/hiddenChannels.ts";
import { platformName } from "../library/platform.ts";
import { thumbnailUrl } from "../library/thumbnailUrl.ts";
import { turnedOffAmong } from "../push/prefs.ts";
import { latestProgress } from "./events.ts";
import type { DownloadContext } from "./dispatch.ts";
import { isOwnRevision } from "./ownCopy.ts";

export type DownloadRow = Selectable<DownloadsTable> & {
  owner_name: string;
  /** Its video's row; null until a probe or the fetch has made one. */
  media_id: string | null;
  channel: string | null;
  channel_id: string | null;
  /** Whose channels it is in: the site's, or those of the one its owner moved it to. */
  channel_extractor: string | null;
  uploader: string | null;
  webpage_url: string | null;
  duration: number | null;
  thumbnail_key: string | null;
  /** The library entry it is a new version of (docs/library.md "Versions"); null for most. */
  version_of: string | null;
};

const iso = (d: Date | null) => (d === null ? null : d.toISOString());

/**
 * Downloads with their owner's name; `userId` null lists everyone's, `active` only the queued and
 * running ones. Active first, then newest.
 */
export async function downloadRows(
  db: Kysely<Database>,
  opts: { userId: string | null; ids?: string[]; limit?: number; active?: boolean },
): Promise<DownloadRow[]> {
  return db
    .selectFrom("downloads as d")
    .innerJoin("users as u", "u.id", "d.user_id")
    .leftJoin("media as m", (j) =>
      j.onRef("m.extractor", "=", "d.extractor").onRef("m.video_id", "=", "d.video_id"),
    )
    .leftJoin("media_edits as ed", (j) =>
      j.onRef("ed.media_id", "=", "m.id").onRef("ed.user_id", "=", "d.user_id"),
    )
    .selectAll("d")
    .select([
      "u.display_name as owner_name",
      "m.id as media_id",
      eff.channel.as("channel"),
      eff.channelId.as("channel_id"),
      eff.channelExtractor.as("channel_extractor"),
      "m.uploader",
      "m.webpage_url",
      "m.duration",
      "m.thumbnail_key",
      // The entry a refetch makes a new version of, or (an automatic refetch's better copy) the
      // owner's entry playing the copy it replaces, then the one it brought.
      sql<string | null>`coalesce(d.version_for_entry_id, (
        SELECT e.id FROM library_entries e
        WHERE d.upgrade_of_rendition_id IS NOT NULL AND e.user_id = d.user_id
          AND e.rendition_id IN (d.upgrade_of_rendition_id, d.rendition_id)
        ORDER BY e.added_at DESC LIMIT 1))`.as("version_of"),
    ])
    .$if(opts.userId !== null, (qb) => qb.where("d.user_id", "=", opts.userId ?? ""))
    .$if(opts.ids !== undefined, (qb) => qb.where("d.id", "in", opts.ids ?? []))
    .$if(opts.active === true, (qb) => qb.where("d.state", "in", ["queued", "running"]))
    .orderBy((eb) => eb.case().when("d.state", "in", ["queued", "running"]).then(0).else(1).end())
    .orderBy("d.created_at", "desc")
    .orderBy("d.id", "desc")
    .limit(opts.limit ?? 500)
    .execute();
}

/** What is known of the download's video so far, called as the library will call it. */
function videoOf(r: DownloadRow): DownloadVideo | null {
  if (r.media_id === null) return null;
  return {
    channel: r.channel ?? r.uploader ?? platformName(r.extractor, r.webpage_url),
    duration: r.duration,
    thumbnailUrl: thumbnailUrl(`/api/downloads/${r.id}/thumbnail`, r.thumbnail_key),
  };
}

/** Whether its owner, who hides `channels`, keeps it out of the library; so while it can't be told. */
function isHidden(r: DownloadRow, channels: ReadonlySet<string> | undefined): boolean {
  if (channels === undefined) return false;
  if (r.media_id === null) return true;
  const key = channelKey(r.channel_extractor ?? r.extractor, r.channel_id, r.channel ?? r.uploader);
  return key !== null && channels.has(key);
}

/** The wait for its owner's OK; none once it is dispatched, done or dropped. */
function sizeHoldOf(r: DownloadRow, limitBytes: number, noToasts: ReadonlySet<string>) {
  if (r.state !== "queued" || r.size_held_bytes === null) return null;
  const { size_held_at: held, size_toast_dismissed_at: dismissed } = r;
  // Dismissed since it was held: a hold after that (cancelled, then retried) asks anew.
  const seen = held !== null && dismissed !== null && dismissed >= held;
  return {
    expectedBytes: Number(r.size_held_bytes),
    limitBytes,
    toast: !seen && !noToasts.has(r.user_id),
  };
}

export async function toDownloads(ctx: DownloadContext, rows: DownloadRow[]): Promise<Download[]> {
  const active = rows
    .filter((r) => r.state === "running" || r.state === "queued")
    .map((r) => r.fetch_key);
  const progress = await latestProgress(ctx.db, [...new Set(active)]);
  const hidden = await hiddenChannelsOf(ctx.db, [...new Set(rows.map((r) => r.user_id))]);
  const asked = rows.filter((r) => r.size_held_bytes !== null).map((r) => r.user_id);
  const noToasts = await turnedOffAmong(ctx.db, "toast", [...new Set(asked)], "large_downloads");
  return rows.map((r) => {
    const kind = DownloadErrorKind.safeParse(r.error_kind);
    return {
      id: r.id,
      owner: { id: r.user_id, displayName: r.owner_name },
      url: r.url,
      title: r.title,
      extractor: r.extractor,
      videoId: r.video_id,
      profileId: r.profile_id,
      fetchKey: r.fetch_key,
      state: r.state,
      progress: r.state === "running" ? (progress.get(r.fetch_key) ?? null) : null,
      errorKind: kind.success ? kind.data : null,
      errorMessage: r.error_message,
      stderrTail: r.stderr_tail,
      attempts: r.attempts,
      retryAt: iso(r.retry_at),
      sizeHold: sizeHoldOf(r, ctx.limits.largeDownloadBytes, noToasts),
      endWaitSince: r.state === "queued" ? iso(r.end_wait_since) : null,
      site: r.upgrade_of_rendition_id === null ? linkSite(r.url) : null,
      withCookies:
        isOwnRevision(r.profile_revision) && r.state !== "done" && r.state !== "cancelled",
      createdAt: r.created_at.toISOString(),
      startedAt: iso(r.started_at),
      finishedAt: iso(r.finished_at),
      audioOnly: (r.args as { audioOnly?: unknown }).audioOnly === true,
      video: videoOf(r),
      hidden: isHidden(r, hidden.get(r.user_id)),
      versionOf: r.version_of,
    };
  });
}
