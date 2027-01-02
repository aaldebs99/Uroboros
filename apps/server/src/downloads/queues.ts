import type { StreamVideoCodec } from "@uroboros/contract";
import type { StreamReplay } from "@uroboros/ytdlp";
import type { Kysely } from "kysely";
import type { Database } from "../db/schema.ts";
import { JobQueue } from "../jobs/queues.ts";
import type { Message } from "../push/pusher.ts";
import type { Urgency } from "../push/sender.ts";
import type { LiveCheckJob } from "../streamChannels/due.ts";
import type { CheckJob } from "../subscriptions/queue.ts";
import type { PlaybackJob } from "../transcode/sessionQueue.ts";
import type { ProfileArgs } from "./profiles.ts";

/** Probe a pasted link (docs/downloads.md). */
export interface ProbeJob {
  requestId: string;
}

/**
 * Fetch a video's SponsorBlock segments again for one person's entry (the probe queue's `skips`
 * jobs; docs/automation.md#sponsorblock).
 */
export interface SkipsJob {
  entryId: string;
  userId: string;
  /** A refresh as the entry's page opened: no toast, and nothing said unless something changed. */
  quiet?: boolean;
  /** The leader's re-check of a new video (quiet too), logged in Admin › Health's Events. */
  recheck?: boolean;
}

/**
 * Fetch the subtitles a rate limit held back from a video's fetch, once the site's cooldown is
 * over (the probe queue's `subtitles` jobs; docs/downloads.md "Rate limits"). `userId` is the
 * person whose saved logins it signs in with: the fetch's earliest waiter.
 */
export interface SubtitlesJob {
  mediaId: string;
  renditionId: string;
  url: string;
  userId: string;
  /** The fetch's profile's languages; absent in a job from before profiles had them (English). */
  subtitles?: { languages: string[]; automatic: boolean };
  /** The profile's pacing of requests and subtitles (`--sleep-requests`, `--sleep-subtitles`). */
  pacing?: string[];
}

/** Fetch one video in one profile revision; every download waiting on `fetchKey` is settled. */
export interface FetchJob {
  fetchKey: string;
  extractor: string;
  videoId: string;
  url: string;
  profileId: string;
  profileName: string;
  revision: string;
  args: ProfileArgs;
}

/**
 * See whether a held recording's broadcast has ended (the probe queue's `end-check` jobs;
 * docs/downloads.md "Live links"): `url` is the fetch's link.
 */
export interface EndCheckJob {
  fetchKey: string;
  url: string;
}

/**
 * Ask YouTube again whether a subscription's new video has a better copy than the one stored (the
 * probe queue's `refetch-check` jobs; docs/automation.md "A better copy"): one job per video and
 * profile, run at each of `UROBOROS_AUTO_REFETCH_HOURS` after `since`, as the subscription's owner.
 */
export interface RefetchCheckJob {
  mediaId: string;
  profileId: string;
  userId: string;
  /** Null for a round run after the subscription was deleted (its video stays in the library). */
  subscriptionId: string | null;
  /** When its first copy was stored (ms): the hours count from it. */
  since: number;
}

/**
 * A person's Refetch of their entry (the probe queue's `refetch` jobs; docs/library.md "Versions"):
 * the site is asked first, unless `force`.
 */
export interface RefetchJob {
  entryId: string;
  userId: string;
  force?: boolean;
}

/** File a finished upload in its person's library (docs/uploads.md). */
export interface UploadJob {
  uploadId: string;
}

/** Make a copy of a video without its SponsorBlock segments (docs/transcoding.md). */
export interface ExportJob {
  exportId: string;
}

/** Make a video's hover preview clip (docs/library.md "Hover previews"). */
export interface PreviewJob {
  mediaId: string;
}

/** Read a video's stills for smart search, or (null) fetch its model (docs/smart-search.md). */
export interface PicturesJob {
  mediaId: string | null;
}

/** A pasted link checked before it is watched (docs/streams.md#checking-a-link). */
export interface StreamCheckJob {
  checkId: string;
}

/** Probe one person's stream link (the probe queue's `stream` jobs; docs/streams.md). */
export interface StreamProbeJob {
  viewId: string;
  /** The video codecs the person's browser decodes smoothly (none said: H.264 alone). */
  videoCodecs?: StreamVideoCodec[];
  /** Where a video on demand starts, one its person goes on with; absent for its beginning. */
  from?: number;
}

/**
 * Pull a stream while anyone watches it (`stream` queue; docs/streams.md); `from`: a video on
 * demand's jump, queued while no pull ran.
 */
export interface StreamPullJob {
  streamId: string;
  from?: number;
  /** The probe's answer, loaded rather than extracting the link again while it lasts. */
  replay?: StreamReplay;
}

/** One push to all of a person's devices (`notify` queue; docs/push.md). */
export interface NotifyJob {
  userId: string;
  message: Message;
  urgency: Urgency;
}

export interface DownloadQueues {
  /**
   * Pasted links' probes, (`skips`) SponsorBlock refetches, (`subtitles`) subtitles a rate limit
   * held back, (`stream`) stream links' probes, (`stream-check`) links checked before they are
   * watched, (`end-check`) held recordings' broadcasts, (`refetch-check`) subscriptions' new
   * videos asked about again and (`refetch`) a person's Refetch: each one quick yt-dlp run.
   */
  probe: JobQueue<
    | ProbeJob
    | SkipsJob
    | SubtitlesJob
    | StreamProbeJob
    | StreamCheckJob
    | EndCheckJob
    | RefetchCheckJob
    | RefetchJob
  >;
  download: JobQueue<FetchJob>;
  /** Subscription checks and "latest" downloads (docs/automation.md). */
  automation: JobQueue<CheckJob>;
  notify: JobQueue<NotifyJob>;
  /** Playback sessions' runs (docs/transcoding.md). */
  playback: JobQueue<PlaybackJob>;
  /** Finished uploads, filed in their person's library (docs/uploads.md). */
  upload: JobQueue<UploadJob>;
  /** Copies without SponsorBlock segments, re-encoded to save (docs/transcoding.md). */
  export: JobQueue<ExportJob>;
  /** Hover preview clips (docs/library.md). */
  preview: JobQueue<PreviewJob>;
  /** Smart search's stills and model (docs/smart-search.md). */
  pictures: JobQueue<PicturesJob>;
  /** Streams' pulls (docs/streams.md). */
  stream: JobQueue<StreamPullJob>;
  /** Saved stream channels' live checks (docs/streams.md#channels). */
  live: JobQueue<LiveCheckJob>;
}

/** The producer side of every queue (docs/jobs.md). */
export function createDownloadQueues(db: Kysely<Database>): DownloadQueues {
  return {
    probe: new JobQueue<
      ProbeJob | SkipsJob | SubtitlesJob | StreamProbeJob | StreamCheckJob | EndCheckJob
    >(db, "probe"),
    download: new JobQueue<FetchJob>(db, "download"),
    automation: new JobQueue<CheckJob>(db, "automation"),
    notify: new JobQueue<NotifyJob>(db, "notify"),
    playback: new JobQueue<PlaybackJob>(db, "playback"),
    upload: new JobQueue<UploadJob>(db, "upload"),
    export: new JobQueue<ExportJob>(db, "export"),
    preview: new JobQueue<PreviewJob>(db, "preview"),
    pictures: new JobQueue<PicturesJob>(db, "pictures"),
    stream: new JobQueue<StreamPullJob>(db, "stream"),
    live: new JobQueue<LiveCheckJob>(db, "live"),
  };
}
