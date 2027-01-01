import type { DownloadContext } from "../downloads/dispatch.ts";
import type { FetchSource } from "./sourceFingerprint.ts";
import type { FetchFeed } from "../subscriptions/watch/feed.ts";
import type { PushService } from "../push/service.ts";
import type { SponsorBlockClient } from "../sponsorblock/client.ts";
import type { OpenedLogin } from "../siteLogins/forJobs.ts";
import type { MediaStore } from "../storage/index.ts";
import type { PlaybackBus } from "../transcode/bus.ts";
import type { HwAccel, PipelineMemo } from "../transcode/hwaccel.ts";
import type { SmartSearch } from "../smartSearch/service.ts";

/** What the probe and fetch processors need. */
export interface WorkerDeps extends DownloadContext {
  store: MediaStore;
  /** Per-job scratch directories go under here. */
  workDir: string;
  ytdlp: {
    binary: string;
    env?: Record<string, string>;
    /**
     * `UROBOROS_SECRETS_KEY`, which opens people's saved site logins for their runs; null runs
     * without any.
     */
    secretsKey: Buffer | null;
    /**
     * The saved logins of the person a run is for, set per job by `withLoginsOf` (`logins.ts`);
     * a shared fetch reads its own (`loginsForFetch`).
     */
    logins?: readonly OpenedLogin[];
    /**
     * The person's own cookies for the one link looked at, at their word, set by `withCookiesFor`
     * (`logins.ts`) and by nothing else.
     */
    cookies?: string;
    /** Node, for yt-dlp's JavaScript challenges (the worker passes its own binary). */
    jsRuntime?: string;
  };
  ffprobe: { binary: string; env?: Record<string, string> };
  /**
   * The image's own ffmpeg (yt-dlp's build, never the transcoder's), for the frame that is the
   * thumbnail of an upload (docs/uploads.md) or a download (docs/library.md) without one.
   */
  ffmpeg: { binary: string; env?: Record<string, string> };
  /** The process's push service, for the `notify` consumer. */
  push: PushService;
  /** Playback sessions this process runs at once (0: it takes none). */
  transcodeConcurrency: number;
  /** The replicas' playback bus (want/ready/stop), shared with the api. */
  playbackBus: PlaybackBus;
  /** Playback sessions' transcoder (docs/transcoding.md). */
  transcoder: Transcoder;
  /** Whether new videos get hover preview clips (`UROBOROS_GENERATE_PREVIEWS`; docs/library.md). */
  generatePreviews: boolean;
  /**
   * How a hover preview is made (`UROBOROS_PREVIEW_METHOD`): a 480p copy downloaded from the
   * video's site, or encoded from the stored file. Ignored while `generatePreviews` is off.
   */
  previewMethod: "download" | "transcode";
  /** SponsorBlock's API, asked for YouTube videos' segments (docs/automation.md#sponsorblock). */
  sponsorBlock: SponsorBlockClient;
  /** How YouTube's feed is fetched (docs/automation.md#checks): `fetch` unless a test stands in. */
  fetchFeed?: FetchFeed;
  /**
   * How a source format's server is asked for its file's ETag and Last-Modified (a copy's
   * fingerprint, docs/library.md "Versions"): `fetch` unless a test stands in.
   */
  fetchSource?: FetchSource;
  /**
   * Streams (docs/streams.md): the pulls this process runs at once (0: it takes none), and the
   * bytes a live stream's replay window keeps.
   */
  streams: { concurrency: number; replayBytes: number };
  /** Smart search, whose stills this replica reads (docs/smart-search.md); none while it is off. */
  smartSearch?: SmartSearch | null;
}

export interface Transcoder {
  ffmpeg: { binary: string; env?: Record<string, string> };
  ffprobe: { binary: string; env?: Record<string, string> };
  /** This replica's GPU (`UROBOROS_TRANSCODE_HWACCEL`). */
  hwaccel: HwAccel;
  vaapiDevice: string;
  /** Whether the GPU passed the startup test; false sends every run to the CPU. */
  gpuWorks: boolean;
  /** Pipelines that failed on a kind of source, on this replica. */
  memo: PipelineMemo;
}
