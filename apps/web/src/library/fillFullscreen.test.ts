import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Video.js's fullscreen fills the screen in place of the system's player where the container opts
 * in (patches/@videojs__core.patch): an iPhone's home-screen app, which has no element fullscreen.
 * Run on both of the package's builds.
 */

const require = createRequire(import.meta.url);
// @videojs/core comes with @videojs/react, not on its own.
const core = dirname(createRequire(require.resolve("@videojs/react")).resolve("@videojs/core"));
const presentation = (build: "dev" | "default") =>
  join(core, "..", build, "dom", "presentation", "fullscreen.js");

interface FullscreenModule {
  requestFullscreen: (container: HTMLElement, media: unknown) => Promise<void>;
  exitFullscreen: (media: unknown, container?: HTMLElement) => Promise<void>;
  isFullscreen: (container: HTMLElement, media: unknown) => boolean;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Video.js's fullscreen, filling the screen", () => {
  for (const build of ["dev", "default"] as const) {
    it(`fills an opted-in container instead of the system's player, and leaves (${build} build)`, async () => {
      const m = (await import(/* @vite-ignore */ presentation(build))) as FullscreenModule;
      const container = document.createElement("div");
      container.setAttribute("data-uro-fill-fallback", "");
      document.body.append(container);
      const media = { webkitSetPresentationMode: vi.fn() };
      const changes = vi.fn();
      container.addEventListener("uro-fillchange", changes);
      await m.requestFullscreen(container, media);
      expect(container).toHaveAttribute("data-uro-fill");
      expect(m.isFullscreen(container, media)).toBe(true);
      expect(media.webkitSetPresentationMode).not.toHaveBeenCalled();
      await m.exitFullscreen(media, container);
      expect(container).not.toHaveAttribute("data-uro-fill");
      expect(m.isFullscreen(container, media)).toBe(false);
      expect(changes).toHaveBeenCalledTimes(2);
    });

    it(`hands a container that didn't opt in to the system's player (${build} build)`, async () => {
      const m = (await import(/* @vite-ignore */ presentation(build))) as FullscreenModule;
      const container = document.createElement("div");
      const media = { webkitSetPresentationMode: vi.fn() };
      await m.requestFullscreen(container, media);
      expect(media.webkitSetPresentationMode).toHaveBeenCalledWith("fullscreen");
      expect(container).not.toHaveAttribute("data-uro-fill");
    });
  }
});
