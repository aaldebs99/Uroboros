import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import type { StorageConfig } from "../storage/config.ts";
import type { MediaStore } from "../storage/store.ts";
import type { renditionFacts } from "../transcode/facts.ts";

/** A file's rendition columns, as `renditionFacts` reads them from ffprobe. */
export type Facts = ReturnType<typeof renditionFacts>;

/** One generated media file. */
export interface DemoFile {
  path: string;
  /** The file's extension, which is also its rendition's container. */
  ext: string;
  facts: Facts;
}

/** The files `generate.ts` makes with ffmpeg, for the seed to store. */
export interface DemoAssets {
  /** By sample video id; the upload by `UPLOAD.id`. */
  media: ReadonlyMap<string, DemoFile>;
  /** JPEG thumbnails, keyed like `media`. */
  thumbnails: ReadonlyMap<string, string>;
  /** The watch video's English subtitles (WebVTT). */
  subtitles: string;
  /** The paste preview's thumbnails, as `data:` URLs (the CSP allows no other site's images). */
  previewThumbnails: ReadonlyMap<string, string>;
}

export interface DemoContext {
  db: Kysely<Database>;
  store: MediaStore;
  /** Where keys go: opaque on S3, the layout on a filesystem. */
  storage: StorageConfig;
}

export interface DemoPerson {
  id: string;
  username: string;
  displayName: string;
}

export interface DemoPeople {
  admin: DemoPerson;
  /** Everyone, the admin included. */
  byUsername: ReadonlyMap<string, DemoPerson>;
}

/** What the capture needs (tools/screenshots/src/manifest.ts `DemoIds`, kept in step by hand). */
export interface DemoIds {
  now: string;
  watchEntryId: string;
  channelKey: string;
  playlistId: string;
  requestId: string;
  publicCode: string;
}
