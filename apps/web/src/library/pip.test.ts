import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Picture in picture in Safari's home-screen app too (patches/@videojs__core.patch): Video.js
 * reports it unsupported there, which hides the control bar's button and leaves `i` doing nothing,
 * though iOS takes an installed app's video into picture in picture through WebKit's presentation
 * mode. The app says Safari in its user agent like a tab does, so only the display mode tells them
 * apart. Run on both of the package's builds.
 */

const require = createRequire(import.meta.url);
// @videojs/core comes with @videojs/react, not on its own.
const core = dirname(createRequire(require.resolve("@videojs/react")).resolve("@videojs/core"));
const pipFile = (build: "dev" | "default") =>
  join(core, "..", build, "dom", "presentation", "pip.js");

interface PipModule {
  isPictureInPictureEnabled: () => boolean;
}

/** What an iPhone's home-screen app and Safari tab both send. */
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1";

/** An iPhone's Safari, with the picture in picture API or without, in a tab or the installed app. */
function iphone(opts: { api: boolean; installed: boolean }): void {
  Object.defineProperty(document, "pictureInPictureEnabled", {
    value: opts.api,
    configurable: true,
  });
  Object.defineProperty(navigator, "userAgent", { value: IPHONE_SAFARI, configurable: true });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: opts.installed && query === "(display-mode: standalone)",
  }));
}

async function enabled(build: "dev" | "default"): Promise<boolean> {
  const { isPictureInPictureEnabled } = (await import(
    /* @vite-ignore */ pipFile(build)
  )) as PipModule;
  return isPictureInPictureEnabled();
}

afterEach(() => {
  Reflect.deleteProperty(document, "pictureInPictureEnabled");
  Reflect.deleteProperty(navigator, "userAgent");
  vi.unstubAllGlobals();
});

describe("Video.js's picture in picture", () => {
  for (const build of ["dev", "default"] as const) {
    it(`is offered in Safari's home-screen app (${build} build)`, async () => {
      iphone({ api: true, installed: true });
      expect(await enabled(build)).toBe(true);
    });

    it(`is offered in a Safari tab, as before (${build} build)`, async () => {
      iphone({ api: true, installed: false });
      expect(await enabled(build)).toBe(true);
    });

    it(`is not offered where the browser has no way into it (${build} build)`, async () => {
      iphone({ api: false, installed: true });
      expect(await enabled(build)).toBe(false);
    });
  }
});
