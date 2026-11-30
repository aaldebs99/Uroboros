import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const skinCss = readFileSync(require.resolve("@videojs/react/video/neutral-skin.css"), "utf8");
const liveSkinCss = readFileSync(
  require.resolve("@videojs/react/live-video/neutral-skin.css"),
  "utf8",
);
/** A file of the packaged skin, in one of the package's two builds. */
const skinFile = (build: "dev" | "default", path: string) =>
  readFileSync(
    join(
      dirname(require.resolve("@videojs/react/video")),
      "../../..",
      build,
      "internal/skins",
      path,
    ),
    "utf8",
  );
const volumePopover = (build: "dev" | "default") =>
  skinFile(build, "neutral-video/components/menus/volume-popover.js");
const gestures = (build: "dev" | "default") =>
  skinFile(build, "shared/skins/shared/video/behaviors/gestures.js");
const settingsMenu = (build: "dev" | "default") =>
  skinFile(build, "neutral-video/skins/shared/video/menus/settings-menu.js");
const timeSlider = (build: "dev" | "default") =>
  skinFile(build, "neutral-video/components/sliders/time-slider.js");
/** A preset module of the package, in one of its two builds. */
const presetFile = (build: "dev" | "default", name: string) =>
  readFileSync(
    join(
      dirname(require.resolve("@videojs/react/video")),
      "../../..",
      build,
      "presets/video",
      name,
    ),
    "utf8",
  );
/** A file of the packaged live video preset or skin, in one of the package's two builds. */
const liveFile = (build: "dev" | "default", path: string) =>
  readFileSync(
    join(dirname(require.resolve("@videojs/react/video")), "../../..", build, path),
    "utf8",
  );
const ourCss = readFileSync(resolve(import.meta.dirname, "player.css"), "utf8");
const qualityMenu = readFileSync(resolve(import.meta.dirname, "QualityMenu.tsx"), "utf8");
const livePlayer = readFileSync(resolve(import.meta.dirname, "../stream/LivePlayer.tsx"), "utf8");

describe("player.css against the Neutral video skin", () => {
  // player.css styles the timeline through the skin's own class names, which Video.js does not
  // promise to keep. A rename in an upgrade fails here instead of quietly unstyling the player.
  it("targets only class names the shipped skin still has", () => {
    const targeted = [...new Set(ourCss.match(/\.(?:media|video)-[a-z-]+/g) ?? [])];
    expect(targeted.length).toBeGreaterThan(5);
    const missing = targeted.filter((cls) => !skinCss.includes(cls) && !liveSkinCss.includes(cls));
    expect(missing).toEqual([]);
  });

  // The live skin's Live button says whether playback is at live through `data-live-edge`: lit
  // there (its dot in the live color, the skin's own, on no fill), muted once the replay bar took
  // it back.
  it("lights the Live button at live and mutes it behind", () => {
    expect(liveSkinCss).toMatch(
      /\.media-live-button\[data-live-edge\]:before \{[^}]*background-color: var\(--media-live-color\);/,
    );
    const atLive = /\.uro-player \.media-live-button\[data-live-edge\] \{([^}]*)\}/.exec(ourCss);
    expect(atLive?.[1]).not.toMatch(/background|box-shadow/);
    expect(ourCss).not.toMatch(/\.media-live-button\[data-live-edge\]::?before/);
    // At live it has nothing to do, so it is aria-disabled, which the skin shows at half opacity.
    expect(liveSkinCss).toMatch(/\.media-button\[aria-disabled="true"\] \{[^}]*opacity: \.5;/);
    expect(ourCss).toMatch(
      /\.uro-player \.media-live-button\[data-live-edge\] \{[^}]*opacity: 1;[^}]*cursor: default;/,
    );
    expect(ourCss).toMatch(
      /\.uro-player \.media-live-button:not\(\[data-live-edge\]\) \{[^}]*opacity: 0\.6;/,
    );
  });

  // Both skins' sheets size every button 2.25rem square with no padding, and the live skin widens
  // its Live button at the same weight, so whichever sheet comes later wins. The live player loads
  // the video skin's too (for its menu rows): first, or the Live button is squashed into a square
  // with LIVE spilling over its neighbors.
  it("loads the video skin's sheet before the live skin's in the live player", () => {
    const square =
      /:where\(\.media-skin\[data-theme="neutral"\]\) \.media-button \{\s*width: var\(--media-control-size\);/;
    expect(skinCss).toMatch(square);
    expect(liveSkinCss).toMatch(square);
    expect(liveSkinCss).toMatch(
      /:where\(\.media-skin\[data-theme="neutral"\]\) \.media-live-button \{[^}]*width: auto;/,
    );
    const imports = [...livePlayer.matchAll(/^import "(@videojs\/react\/[^"]+\.css)";$/gm)].map(
      (m) => m[1],
    );
    expect(imports).toEqual([
      "@videojs/react/video/neutral-skin.css",
      "@videojs/react/live-video/neutral-skin.css",
    ]);
  });

  // Captions are turned on and off from the settings menu's Captions submenu alone, so the control
  // bar has no button of its own for them.
  it("hides the skin's own captions button", () => {
    expect(ourCss).toMatch(
      /\.uro-player \.video-controls-captions-button \{\s*display: none;\s*\}/,
    );
  });

  // On phones the player runs edge to edge (WatchPlayer), so its corners are square there: the
  // skin rounds itself through this variable, which a rename would quietly bring back.
  /** Our phone-only rules for the player: the body of `@media (width < 48rem) { .uro-player { … } }`. */
  const phoneRules = () =>
    /@media \(width < 48rem\) \{\s*\.uro-player \{([^}]*)\}\s*\}/.exec(ourCss)?.[1] ?? "";

  it("squares the player's corners below md, through the variable the skin rounds it with", () => {
    expect(skinCss).toMatch(
      /\.media-container[^{]*\{[^}]*border-radius: var\(--media-video-border-radius\)/,
    );
    expect(phoneRules()).toMatch(/--media-video-border-radius: 0;/);
  });

  // On phones a play/pause button sits over the middle of the picture, coming and going with the
  // controls: the skin's own center play button, which it hides once playback starts through these
  // two variables.
  it("keeps the skin's center play button once playing, below md", () => {
    expect(skinCss).toMatch(
      /\.video-controls-center-play\[data-started\][^{]*\{[^}]*pointer-events: var\(--media-center-play-started-pointer-events, none\)[^}]*opacity: var\(--media-center-play-started-opacity, 0\)/,
    );
    expect(phoneRules()).toMatch(/--media-center-play-started-opacity: 1;/);
    expect(phoneRules()).toMatch(/--media-center-play-started-pointer-events: auto;/);
  });

  // The title over the picture is the skin's own (its top-left line over a shade, coming and going
  // with the controls), filled from the player's `title`. An upgrade that dropped it would quietly
  // take the title away.
  it.each(["dev", "default"] as const)(
    "still draws its own title, which the player's title fills (%s build)",
    (build) => {
      const skin = skinFile(build, "neutral-video/skin.js");
      expect(skin).toContain('import { Title } from "../shared/components/display/title.js";');
      expect(skin).toContain("jsx(Title, {})");
      expect(skinCss).toMatch(/\.media-title \{[^}]*position: absolute;/);
    },
  );

  // QualityMenu dresses itself in the skin's menu classes, so it looks like the skin's own.
  it("dresses the Quality menu only in class names the shipped skin still has", () => {
    const used = [...new Set(qualityMenu.match(/media-[a-z-]+/g) ?? [])];
    expect(used.length).toBeGreaterThan(8);
    expect(used.filter((cls) => !skinCss.includes(`.${cls}`))).toEqual([]);
  });
});

describe("patches/@videojs__react.patch", () => {
  // pnpm applies it on install (patchedDependencies); this proves the installed skin has it.
  it.each(["dev", "default"] as const)(
    "exposes the player's extension registrar, through which a saved clip windows the timeline (%s build)",
    (build) => {
      expect(presetFile(build, "extensions.js")).toContain(
        'export { useExtensionRegistrar } from "../../player/context.js";',
      );
    },
  );

  it.each(["dev", "default"] as const)(
    "opens the volume slider as soon as the pointer reaches the mute button (%s build)",
    (build) => {
      expect(volumePopover(build)).toMatch(/openOnHover: true,\s*delay: 0,/);
    },
  );

  it.each(["dev", "default"] as const)(
    "seeks on a double tap at the sides by touch only, so a mouse double-click is fullscreen (%s build)",
    (build) => {
      for (const region of ["left", "right"]) {
        expect(gestures(build)).toMatch(
          new RegExp(`action: "seekStep",\\s*pointer: "touch",\\s*region: "${region}"`),
        );
      }
    },
  );

  it.each(["dev", "default"] as const)(
    "shows what the settings slot holds in place of the rendition-only Quality menu (%s build)",
    (build) => {
      expect(presetFile(build, "settings-slot.js")).toMatch(
        /const SettingsMenuSlot = createContext\(null\);[\s\S]*export \{ SettingsMenuSlot \}/,
      );
      const menu = settingsMenu(build);
      expect(menu).toContain(
        'import { SettingsMenuSlot } from "../../../../../../../presets/video/settings-slot.js";',
      );
      expect(menu).toMatch(
        /function QualitySlot\(\) \{\s*return useContext\(SettingsMenuSlot\) \?\? \/\* @__PURE__ \*\/ jsx\(QualityMenu, \{\}\);/,
      );
      expect(menu).toContain("t2 = /* @__PURE__ */ jsx(QualitySlot, {});");
    },
  );

  it.each(["dev", "default"] as const)(
    "shows what the timeline slot holds above the live skin's buttons (%s build)",
    (build) => {
      expect(liveFile(build, "presets/live-video/timeline-slot.js")).toMatch(
        /const LiveTimelineSlot = createContext\(null\);[\s\S]*export \{ LiveTimelineSlot \}/,
      );
      const controls = liveFile(build, "internal/skins/neutral-live-video/layout/controls.js");
      expect(controls).toContain(
        'import { LiveTimelineSlot } from "../../../../presets/live-video/timeline-slot.js";',
      );
      expect(controls).toMatch(
        /function TimelineSlot\(\) \{\s*return useContext\(LiveTimelineSlot\);/,
      );
      expect(controls).toMatch(
        /children: \[\s*\/\* @__PURE__ \*\/ jsx\(TimelineSlot, \{\}\),\s*t3,/,
      );
    },
  );

  it.each(["dev", "default"] as const)(
    "puts the live skin's Live button among its end buttons, just before the settings button (%s build)",
    (build) => {
      const controls = liveFile(build, "internal/skins/neutral-live-video/layout/controls.js");
      expect(controls.match(/jsx\(LiveButton, \{\}\)/g)).toHaveLength(1);
      expect(controls).toMatch(
        /t5,\s*\/\* @__PURE__ \*\/ jsx\(LiveButton, \{\}\),\s*\/\* @__PURE__ \*\/ jsx\(SettingsSlot, \{\}\),/,
      );
    },
  );

  it.each(["dev", "default"] as const)(
    "shows what the timeline slot holds in place of the video skin's time slider and time (%s build)",
    (build) => {
      expect(presetFile(build, "timeline-slot.js")).toMatch(
        /const VideoTimelineSlot = createContext\(null\);[\s\S]*export \{ VideoTimelineSlot \}/,
      );
      const controls = skinFile(build, "neutral-video/layout/controls.js");
      expect(controls).toContain(
        'import { VideoTimelineSlot } from "../../../../presets/video/timeline-slot.js";',
      );
      expect(controls).toMatch(
        /function TimeSliderSlot\(props\) \{\s*const slot = useContext\(VideoTimelineSlot\);\s*return slot === null \? \/\* @__PURE__ \*\/ jsx\(TimeSlider, props\) : slot\.slider;/,
      );
      expect(controls).toMatch(
        /function TimeSlot\(\) \{\s*const slot = useContext\(VideoTimelineSlot\);\s*return slot === null \? \/\* @__PURE__ \*\/ jsxs\(Group, \{/,
      );
      expect(controls).toMatch(/children: \/\* @__PURE__ \*\/ jsx\(TimeSliderSlot, \{/);
      expect(controls).toMatch(/t7,\s*\/\* @__PURE__ \*\/ jsx\(TimeSlot, \{\}\)\s*\]/);
    },
  );

  it.each(["dev", "default"] as const)(
    "draws the SponsorBlock segments' track (label \"skip\") as markers on the timeline, marking skipped ones and each one's category (%s build)",
    (build) => {
      const slider = timeSlider(build);
      expect(slider).toContain(
        'import { TimeSliderMarkers } from "../../../../../ui/time-slider/markers.js";',
      );
      expect(slider).toContain('const uroSkipFilter = { label: "skip" };');
      expect(slider).toMatch(/className: "uro-skip-markers",\s*filter: uroSkipFilter,/);
      // A band playback jumps (cue id "skip:…") is marked; a shown-only one ("show:…") and the
      // highlight ("point:…") aren't. The id's second part, the category, picks the color.
      expect(slider).toContain('"data-skips": marker.cue.id.startsWith("skip:") ? "" : void 0');
      expect(slider).toContain('"data-category": marker.cue.id.split(":")[1]');
      expect(slider).toMatch(
        /children: \[\s*t4,\s*uroSkipMarkers,\s*uroTimeSliderSlot,\s*t5,\s*t11\s*\]/,
      );
    },
  );

  it.each(["dev", "default"] as const)(
    "makes the time slider slot, empty by default (%s build)",
    (build) => {
      expect(presetFile(build, "time-slider-slot.js")).toMatch(
        /const TimeSliderSlot = createContext\(null\);[\s\S]*export \{ TimeSliderSlot \}/,
      );
    },
  );

  it.each(["dev", "default"] as const)(
    "draws what the time slider slot holds over the SponsorBlock marks, under the thumb (%s build)",
    (build) => {
      const slider = timeSlider(build);
      expect(slider).toContain(
        'import { TimeSliderSlot } from "../../../../../presets/video/time-slider-slot.js";',
      );
      expect(slider).toMatch(
        /function TimeSliderSlotOutlet\(\) \{\s*return useContext\(TimeSliderSlot\);/,
      );
    },
  );
});
