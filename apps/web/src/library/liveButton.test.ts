import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * Video.js's Live button goes back to where live plays (patches/@videojs__core.patch): to the
 * player's target behind the newest part (`liveEdgeStart`, a low-latency playlist's
 * PART-HOLD-BACK), not to the newest second, which leaves nothing buffered and stalls at once.
 * Where the player doesn't say, still the newest second. Run on both of the package's builds.
 */

const require = createRequire(import.meta.url);
// @videojs/core comes with @videojs/react, not on its own.
const core = dirname(createRequire(require.resolve("@videojs/react")).resolve("@videojs/core"));
const buttonFile = (build: "dev" | "default") =>
  join(core, "..", build, "core", "ui", "live-button", "core.js");

interface ButtonModule {
  LiveButtonCore: new () => { seekToLive: (media: unknown) => Promise<void> };
}

/** Where the Live button seeks a stream playing 80 s behind, the player's live target as given. */
async function seeksTo(build: "dev" | "default", liveEdgeStart: number): Promise<unknown> {
  const { LiveButtonCore } = (await import(/* @vite-ignore */ buttonFile(build))) as ButtonModule;
  const seek = vi.fn(() => Promise.resolve());
  const media = {
    targetLiveWindow: Number.POSITIVE_INFINITY,
    seekable: [[0, 150]],
    liveEdgeStart,
    currentTime: 50,
    seek,
  };
  await new LiveButtonCore().seekToLive(media);
  return seek.mock.calls[0]?.[0 as never];
}

describe("Video.js's Live button", () => {
  for (const build of ["dev", "default"] as const) {
    it(`goes back to where live plays, not the newest second (${build} build)`, async () => {
      expect(await seeksTo(build, 147)).toBe(147);
    });

    it(`goes to the newest second where the player doesn't say (${build} build)`, async () => {
      expect(await seeksTo(build, Number.NaN)).toBe(150);
    });
  }
});
