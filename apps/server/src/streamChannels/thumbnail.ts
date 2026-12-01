import type { ProbeResult } from "@uroboros/ytdlp";
import { sql } from "kysely";
import { contentTypeOf } from "../storage/contentType.ts";
import { imageExt } from "../uploads/images.ts";
import type { WorkerDeps } from "../worker/deps.ts";
import type { ChannelRow } from "./store.ts";

/**
 * A saved channel's live thumbnail (docs/streams.md#channels): the image its site shows of what it
 * is live with, fetched by its live check and kept in the media store under `.stream-channels/<id>/`,
 * so a browser loads it from the app (the CSP allows no other image host) and never asks the site.
 */

type VideoInfo = Extract<ProbeResult, { kind: "video" }>;

/**
 * The only hosts a thumbnail is fetched from: a generic extractor's page could name any address,
 * one inside the server's network among them.
 */
const IMAGE_HOSTS = new Set(["static-cdn.jtvnw.net", "i.ytimg.com", "web.kick.com"]);
const MAX_BYTES = 1024 * 1024;
const FETCH_MS = 5000;

/** How long a broadcast's copy stands before a check fetches it again: the sites redraw theirs every 5 minutes. */
export const THUMBNAIL_FRESH_MS = 4 * 60_000;

/** The stored copy's key; a channel's folder is trashed with its row. */
export const thumbnailKey = (channelId: string, ext: string): string =>
  `.stream-channels/${channelId}/live.${ext}`;

/** The address, if it is https on one of `hosts`. */
function allowed(url: string | null, hosts: ReadonlySet<string> = IMAGE_HOSTS): string | null {
  if (url === null) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && hosts.has(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}
const TWITCH_HOST = new Set(["static-cdn.jtvnw.net"]);
const YOUTUBE_HOST = new Set(["i.ytimg.com"]);

const TWITCH_SIZE = /-\d+x\d+\.jpg$/;
const YOUTUBE_ID = /^[\w-]{11}$/;
const KICK_CHANNEL_ID = /^\d+$/;

/**
 * The image the site shows of a broadcast, at 1280x720 where it serves sizes: Twitch's preview (a
 * fixed address, redrawn every 5 minutes), YouTube's `hq720_live` (or a scheduled one's own
 * thumbnail), and Kick's channel thumbnail (Kick's API leaves yt-dlp's empty). None for other sites.
 */
export function liveThumbnailUrl(site: string, info: VideoInfo, live: boolean): string | null {
  switch (site) {
    case "twitch":
      return allowed(info.thumbnail?.replace(TWITCH_SIZE, "-1280x720.jpg") ?? null, TWITCH_HOST);
    case "youtube":
      if (!live) return allowed(info.thumbnail, YOUTUBE_HOST);
      return YOUTUBE_ID.test(info.id) ? `https://i.ytimg.com/vi/${info.id}/hq720_live.jpg` : null;
    case "kick":
      return info.channelId !== null && KICK_CHANNEL_ID.test(info.channelId)
        ? `https://web.kick.com/api/v1/channels/${info.channelId}/thumbnail.jpeg?height=720`
        : null;
    default:
      return null;
  }
}

/** `fetch`, or a stand-in for it in tests. */
export type FetchImage = (url: string, init: RequestInit) => Promise<Response>;

/** The body, unless it runs past `max` bytes (then it stops reading). */
async function readCapped(body: ReadableStream<Uint8Array>, max: number): Promise<Buffer | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * The image at `url`, if it is on one of IMAGE_HOSTS over https, answers 200 without a redirect
 * within 5 s, stays under 1 MiB, and is a JPEG, PNG or WebP by its first bytes; null otherwise.
 * Throws only as the fetch does (the network).
 */
export async function fetchThumbnail(
  url: string,
  fetchImage: FetchImage = fetch,
): Promise<{ bytes: Buffer; ext: "jpg" | "png" | "webp" } | null> {
  if (allowed(url) === null) return null;
  const res = await fetchImage(url, { redirect: "error", signal: AbortSignal.timeout(FETCH_MS) });
  if (res.status !== 200 || res.body === null) {
    await res.body?.cancel();
    return null;
  }
  const bytes = await readCapped(res.body, MAX_BYTES);
  const ext = bytes === null ? null : imageExt(bytes);
  return bytes === null || ext === null ? null : { bytes, ext };
}

/** What a check saw the channel show: its broadcast, live or scheduled. */
export interface Showing {
  live: boolean;
  info: VideoInfo;
}

/** Forgets the copy, then deletes it (a delete that fails leaves it to be overwritten or trashed). */
async function dropThumbnail(deps: WorkerDeps, ch: ChannelRow): Promise<boolean> {
  const key = ch.live_thumbnail_key;
  if (key === null) return false;
  await deps.db
    .updateTable("stream_channels")
    .set({ live_thumbnail_key: null, live_thumbnail_at: null })
    .where("id", "=", ch.id)
    .execute();
  await deps.store.delete(key).catch((err: unknown) => {
    deps.logger.warn({ err, channelId: ch.id }, "deleting a live thumbnail failed");
  });
  return true;
}

/** Whether the copy is of this broadcast and recent enough. */
function fresh(ch: ChannelRow, showing: Showing): boolean {
  if (ch.live_thumbnail_key === null || ch.live_thumbnail_at === null) return false;
  const same = showing.live
    ? ch.live_state === "live" && ch.live_video_id === showing.info.id
    : ch.live_state === "upcoming";
  return same && Date.now() - ch.live_thumbnail_at.getTime() < THUMBNAIL_FRESH_MS;
}

/** Stores the fetched image as the channel's copy; false if the channel went meanwhile. */
async function storeThumbnail(
  deps: WorkerDeps,
  ch: ChannelRow,
  got: { bytes: Buffer; ext: string },
): Promise<boolean> {
  const key = thumbnailKey(ch.id, got.ext);
  await deps.store.putBytes(key, got.bytes, contentTypeOf(got.ext));
  const row = await deps.db
    .updateTable("stream_channels")
    .set({ live_thumbnail_key: key, live_thumbnail_at: sql<Date>`now()` })
    .where("id", "=", ch.id)
    .returning("id")
    .executeTakeFirst();
  // The channel went while this was fetched (its folder trashed already): this copy goes too.
  const gone = row === undefined ? key : null;
  // An image of another type than the last leaves the last one behind.
  const old = ch.live_thumbnail_key;
  const replaced = old !== null && old !== key ? old : null;
  for (const stale of [gone, replaced]) {
    if (stale !== null) await deps.store.delete(stale).catch(() => undefined);
  }
  return row !== undefined;
}

/**
 * Keeps the channel's copy of its live thumbnail as a check saw it (`ch` as it was before): fetched
 * for a new broadcast or once THUMBNAIL_FRESH_MS old, dropped once it shows nothing. A fetch or a
 * store that fails keeps what there was and never fails the check. Whether the copy changed.
 */
export async function keepThumbnail(
  deps: WorkerDeps,
  ch: ChannelRow,
  showing: Showing | null,
  fetchImage: FetchImage = fetch,
): Promise<boolean> {
  try {
    if (showing === null) return await dropThumbnail(deps, ch);
    if (fresh(ch, showing)) return false;
    const url = liveThumbnailUrl(ch.site, showing.info, showing.live);
    const got = url === null ? null : await fetchThumbnail(url, fetchImage);
    if (got === null) return false;
    return await storeThumbnail(deps, ch, got);
  } catch (err) {
    deps.logger.info({ err, channelId: ch.id }, "a live thumbnail could not be kept");
    return false;
  }
}
