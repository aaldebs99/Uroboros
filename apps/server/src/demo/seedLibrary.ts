import { randomUUID } from "node:crypto";
import type { Kysely, Selectable } from "kysely";
import type { Database, FormatProfilesTable } from "../db/schema.ts";
import { dayOf, uploadKey } from "../uploads/keys.ts";
import { type MediaNames, renditionKey, sidecarKey, subtitleKey } from "../storage/layout.ts";
import { contentTypeOf } from "../storage/contentType.ts";
import {
  type DemoVideo,
  UPLOAD,
  VIDEOS,
  WATCH_CHAPTERS,
  WATCH_SEGMENTS,
  WATCH_VIDEO_ID,
  channelOf,
  daysBefore,
} from "./catalog.ts";
import type { DemoAssets, DemoContext, DemoFile, DemoPeople } from "./seedTypes.ts";

type Profile = Selectable<FormatProfilesTable>;

/** One stored sample video: its media and rendition, and each person's entry of it. */
export interface SeededVideo {
  videoId: string;
  mediaId: string;
  renditionId: string;
  /** Entry ids by user id. */
  entries: Map<string, string>;
}

export type SeededLibrary = Map<string, SeededVideo>;

/** Who else keeps which sample videos, besides the admin, who keeps them all. */
const OTHERS: Record<string, readonly string[]> = {
  sam: ["s0urD0ugh24", "r4m3nBr0th1", "aLp1neRidge", "f0gL4keDawn"],
  priya: ["w3athStat10", "k3yb0ardBld", "lR3adMapsEp"],
  leo: ["n1ghtTr41n0", "s4tUrnR1ngs"],
};

/** The built-in profiles a sample rendition claims: video, music, or talk. */
export async function builtInProfiles(
  db: Kysely<Database>,
): Promise<Record<"video" | "music" | "talk", Profile>> {
  const rows = await db
    .selectFrom("format_profiles")
    .selectAll()
    .where("user_id", "is", null)
    .execute();
  const fallback = rows.find((p) => p.is_default);
  if (fallback === undefined) throw new Error("no default format profile");
  const named = (name: string) => rows.find((p) => p.name === name) ?? fallback;
  return { video: fallback, music: named("Music (MP3)"), talk: named("Audio only (Opus)") };
}

const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

function assetsOf(assets: DemoAssets, id: string): { file: DemoFile; thumbnail: string } {
  const file = assets.media.get(id);
  const thumbnail = assets.thumbnails.get(id);
  if (file === undefined || thumbnail === undefined) throw new Error(`no demo files for ${id}`);
  return { file, thumbnail };
}

/**
 * The size a real download of this length would have: the stand-in files are a frame a second and
 * silence, a few hundred kilobytes, which the library would show as is. About 3.6 Mbit/s for
 * video, 128 kbit/s for MP3 and 96 kbit/s for Opus.
 */
export function plausibleBytes(ext: string, duration: number): number {
  const perSecond = ext === "mp3" ? 16_000 : ext === "opus" ? 12_000 : 450_000;
  return Math.round(duration * perSecond);
}

/** Stores a file under `key` and answers its size. */
async function put(ctx: DemoContext, key: string, path: string, ext: string): Promise<number> {
  return (await ctx.store.put(key, path, contentTypeOf(ext))).size;
}

async function insertMedia(ctx: DemoContext, v: DemoVideo): Promise<string> {
  const channel = channelOf(v.channelId);
  const row = await ctx.db
    .insertInto("media")
    .values({
      extractor: "youtube",
      video_id: v.id,
      title: v.title,
      channel: channel.name,
      channel_id: channel.id,
      uploader: channel.name,
      upload_date: dayOf(daysBefore(v.uploadedDaysAgo)),
      duration: v.duration,
      description: v.description ?? null,
      webpage_url: watchUrl(v.id),
      chapters: JSON.stringify(v.id === WATCH_VIDEO_ID ? WATCH_CHAPTERS : []),
      created_at: daysBefore(v.addedDaysAgo),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

/** A sample video's media, thumbnail, file and rendition; the watch video's subtitles too. */
async function storeVideo(
  ctx: DemoContext,
  assets: DemoAssets,
  profile: Profile,
  v: DemoVideo,
): Promise<{ mediaId: string; renditionId: string }> {
  const { file, thumbnail } = assetsOf(assets, v.id);
  const mediaId = await insertMedia(ctx, v);
  const names: MediaNames = {
    extractor: "youtube",
    id: v.id,
    title: v.title,
    channel: channelOf(v.channelId).name,
    uploader: channelOf(v.channelId).name,
    uploadDate: dayOf(daysBefore(v.uploadedDaysAgo)),
    profile: profile.name,
    ext: file.ext,
  };
  const thumbKey = sidecarKey(ctx.storage, mediaId, names, "thumbnail", "jpg");
  const thumbBytes = await put(ctx, thumbKey, thumbnail, "jpg");
  await ctx.db
    .updateTable("media")
    .set({ thumbnail_key: thumbKey, thumbnail_bytes: thumbBytes })
    .where("id", "=", mediaId)
    .execute();
  const key = renditionKey(ctx.storage, mediaId, profile.id, profile.revision, names);
  await put(ctx, key, file.path, file.ext);
  const rendition = await ctx.db
    .insertInto("renditions")
    .values({
      media_id: mediaId,
      profile_id: profile.id,
      profile_revision: profile.revision,
      storage_key: key,
      size_bytes: plausibleBytes(file.ext, v.duration),
      container: file.ext,
      ...file.facts,
      skip_segments: JSON.stringify(v.id === WATCH_VIDEO_ID ? WATCH_SEGMENTS : []),
      // Just looked up, so opening the watch page asks SponsorBlock for nothing.
      skips_refreshed_at: new Date(),
      created_at: daysBefore(v.addedDaysAgo),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  if (v.id === WATCH_VIDEO_ID) await storeSubtitles(ctx, assets, mediaId, key);
  return { mediaId, renditionId: rendition.id };
}

async function storeSubtitles(
  ctx: DemoContext,
  assets: DemoAssets,
  mediaId: string,
  mediaKey: string,
): Promise<void> {
  const key = subtitleKey(ctx.storage, mediaId, mediaKey, "en");
  await ctx.db
    .insertInto("subtitles")
    .values({
      media_id: mediaId,
      lang: "en",
      name: "English",
      storage_key: key,
      size_bytes: await put(ctx, key, assets.subtitles, "vtt"),
    })
    .execute();
}

/** The admin's upload: a media of its own, with no format profile (docs/uploads.md). */
async function storeUpload(
  ctx: DemoContext,
  assets: DemoAssets,
  adminId: string,
  creator: string,
): Promise<{ mediaId: string; renditionId: string }> {
  const { file, thumbnail } = assetsOf(assets, UPLOAD.id);
  const uploadId = randomUUID();
  const added = daysBefore(UPLOAD.addedDaysAgo);
  const media = await ctx.db
    .insertInto("media")
    .values({
      extractor: "upload",
      video_id: uploadId,
      title: UPLOAD.title,
      channel: creator,
      uploader: creator,
      upload_date: dayOf(added),
      duration: UPLOAD.duration,
      uploaded_by: adminId,
      created_at: added,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const naming = { uploadId, mediaId: media.id, creator, title: UPLOAD.title, ext: file.ext };
  const key = uploadKey(ctx.storage, { ...naming, day: dayOf(added) });
  const thumbKey = `media/${media.id}/thumbnail.jpg`;
  await ctx.db
    .updateTable("media")
    .set({ thumbnail_key: thumbKey, thumbnail_bytes: await put(ctx, thumbKey, thumbnail, "jpg") })
    .where("id", "=", media.id)
    .execute();
  await put(ctx, key, file.path, file.ext);
  const rendition = await ctx.db
    .insertInto("renditions")
    .values({
      media_id: media.id,
      profile_id: null,
      profile_revision: "upload",
      storage_key: key,
      size_bytes: plausibleBytes(file.ext, UPLOAD.duration),
      container: file.ext,
      ...file.facts,
      created_at: added,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return { mediaId: media.id, renditionId: rendition.id };
}

async function addEntry(
  ctx: DemoContext,
  userId: string,
  stored: { mediaId: string; renditionId: string },
  added: Date,
): Promise<string> {
  const row = await ctx.db
    .insertInto("library_entries")
    .values({
      user_id: userId,
      media_id: stored.mediaId,
      rendition_id: stored.renditionId,
      added_at: added,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

/**
 * Every sample video, stored and in the admin's library (the others keep a few too), and the
 * admin's upload. Keyed by video id; the upload by `UPLOAD.id`.
 */
export async function seedLibrary(
  ctx: DemoContext,
  assets: DemoAssets,
  people: DemoPeople,
): Promise<SeededLibrary> {
  const profiles = await builtInProfiles(ctx.db);
  const library: SeededLibrary = new Map();
  for (const v of VIDEOS) {
    const stored = await storeVideo(ctx, assets, profiles[channelOf(v.channelId).kind], v);
    const entries = new Map<string, string>();
    entries.set(
      people.admin.id,
      await addEntry(ctx, people.admin.id, stored, daysBefore(v.addedDaysAgo)),
    );
    for (const [username, ids] of Object.entries(OTHERS)) {
      const person = people.byUsername.get(username);
      if (person !== undefined && ids.includes(v.id)) {
        entries.set(
          person.id,
          await addEntry(ctx, person.id, stored, daysBefore(v.addedDaysAgo, 5)),
        );
      }
    }
    library.set(v.id, { videoId: v.id, ...stored, entries });
  }
  const upload = await storeUpload(ctx, assets, people.admin.id, people.admin.displayName);
  const entry = await addEntry(ctx, people.admin.id, upload, daysBefore(UPLOAD.addedDaysAgo));
  library.set(UPLOAD.id, {
    videoId: UPLOAD.id,
    ...upload,
    entries: new Map([[people.admin.id, entry]]),
  });
  return library;
}

/** The entry `userId` keeps of a sample video. */
export function entryOf(library: SeededLibrary, videoId: string, userId: string): string {
  const entry = library.get(videoId)?.entries.get(userId);
  if (entry === undefined) throw new Error(`no demo entry of ${videoId} for ${userId}`);
  return entry;
}

export const watchUrlOf = watchUrl;
