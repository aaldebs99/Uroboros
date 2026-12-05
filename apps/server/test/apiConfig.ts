import { fileURLToPath } from "node:url";
import { pino } from "pino";
import type { Logger } from "pino";
import type { Config } from "../src/config.ts";
import { DEFAULT_LAYOUT } from "../src/storage/config.ts";

/** The repo's real migrations. */
export const MIGRATIONS = fileURLToPath(new URL("../../../migrations", import.meta.url));

/** A test fixture directory of migrations. */
export const fixtureMigrations = (name: string): string =>
  fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

/** A server config on a free port against `databaseUrl`. */
export function apiConfig(databaseUrl: string, over: Partial<Config> = {}): Config {
  return {
    bind: { host: "127.0.0.1", port: 0 },
    databaseUrl,
    webDist: null,
    bodyLimitBytes: 65_536,
    shutdownGraceMs: 20_000,
    dbStartupGraceSecs: 0,
    migrationsDir: MIGRATIONS,
    push: { publicBaseUrl: null, subject: null, vapid: null, allowedHosts: [], maxDevices: 10 },
    auth: {
      sessionTtlHours: 720,
      trustProxy: false,
      local: { enabled: true, bootstrap: null },
      oidc: null,
    },
    storage: { kind: "filesystem", root: "/tmp/uroboros-api-test", layout: DEFAULT_LAYOUT },
    downloads: {
      maxActivePerUser: 3,
      maxPlaylistEntries: 1000,
      minCheckIntervalMinutes: 60,
      uploadMaxBytes: 10 * 1024 ** 3,
      largeDownloadBytes: 30 * 1024 ** 3,
      maxStreamsPerUser: 5,
    },
    worker: {
      workDir: "/tmp/uroboros-api-test-work",
      subtitles: { langs: null, automatic: false },
      concurrency: 2,
      ytdlpPath: "yt-dlp",
      streams: { concurrency: 0, replayBytes: 4_000_000_000 },
      transcode: {
        concurrency: 0,
        hwaccel: "none",
        vaapiDevice: "/dev/dri/renderD128",
        maxShort: 2160,
      },
      generatePreviews: true,
      previewMethod: "download",
    },
    mcpEnabled: false,
    clipsEnabled: true,
    secretsKey: null,
    ...over,
  };
}

/** A logger that keeps every line it writes, parsed, for assertions on what was logged. */
export function recordingLogger(): { logger: Logger; lines: Record<string, unknown>[] } {
  const lines: Record<string, unknown>[] = [];
  const logger = pino(
    { level: "debug" },
    {
      write(line: string) {
        lines.push(JSON.parse(line) as Record<string, unknown>);
      },
    },
  );
  return { logger, lines };
}
