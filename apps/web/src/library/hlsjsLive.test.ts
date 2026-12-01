import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Video.js's hls.js adapter seeks a playlist with no end to hls.js's live sync position on the first
 * play (`@videojs/hlsjs-video`'s live mixin). Patched (patches/@videojs__hlsjs-video.patch), it
 * leaves one that says where to start (`EXT-X-START`) there, as a stream's video on demand's does
 * (docs/streams.md "On demand: periods and jumps"). Run on both of the package's builds.
 */

const require = createRequire(import.meta.url);
const liveFile = (build: "dev" | "default") =>
  join(dirname(require.resolve("@videojs/hlsjs-video")), "..", build, "live.js");

interface LiveModule {
  HlsJsLiveMixin: (base: new () => EventTarget) => new () => EventTarget;
}
type Handler = (event: string, data?: unknown) => void;

/** Where the video is after its first play, once hls.js read a live playlist starting there or not. */
async function afterFirstPlay(
  build: "dev" | "default",
  startTimeOffset: number | null,
): Promise<number> {
  const { HlsJsLiveMixin } = (await import(/* @vite-ignore */ liveFile(build))) as LiveModule;
  const handlers = new Map<string, Handler[]>();
  // hls.js, as far as the mixin uses it: its events, its live sync position and its config.
  const engine = {
    on: (event: string, fn: Handler) => handlers.set(event, [...(handlers.get(event) ?? []), fn]),
    liveSyncPosition: 40,
    config: {},
    userConfig: {},
  };
  const video = Object.assign(new EventTarget(), {
    autoplay: false,
    currentTime: 0,
    seekable: { length: 1 },
  });
  class Adapter extends EventTarget {
    engine = engine;
    target = video;
  }
  new (HlsJsLiveMixin(Adapter))();
  const emit = (event: string, data?: unknown) => {
    for (const fn of handlers.get(event) ?? []) fn(event, data);
  };
  emit("hlsManifestLoading");
  video.dispatchEvent(new Event("play"));
  emit("hlsLevelLoaded", {
    details: { live: true, type: "EVENT", startTimeOffset, partList: null },
  });
  return video.currentTime;
}

describe("Video.js's seek to the live edge on the first play", () => {
  for (const build of ["dev", "default"] as const) {
    it(`leaves a playlist that says where to start there (${build} build)`, async () => {
      expect(await afterFirstPlay(build, 0)).toBe(0);
    });

    it(`seeks one that doesn't to its live edge, as a live stream's (${build} build)`, async () => {
      expect(await afterFirstPlay(build, null)).toBe(40);
    });
  }
});
