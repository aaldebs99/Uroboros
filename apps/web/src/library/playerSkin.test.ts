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
    // At live it has nothing to do, so it is aria-disabled, which the skin shows at half opacity.
    expect(liveSkinCss).toMatch(/\.media-button\[aria-disabled="true"\] \{[^}]*opacity: \.5;/);
    expect(ourCss).toMatch(
      /\.uro-player \.media-live-button\[data-live-edge\] \{[^}]*opacity: 1;[^}]*cursor: default;/,
    );
    expect(ourCss).toMatch(
      /\.uro-player \.media-live-button:not\(\[data-live-edge\]\) \{[^}]*opacity: 0\.6;/,
    );
  });

  // The live player is the video skin's, whose sheet has no Live button of its own (the live
  // skin's has): player.css gives it the live skin's look, a wide pill with a dot, and the live
  // player loads no live skin sheet.
  it("styles the Live button itself, the video skin's sheet having no rules for it", () => {
    expect(skinCss).not.toMatch(/\.media-live-button \{/);
    expect(ourCss).toMatch(
      /\.uro-player \.media-live-button \{[^}]*width: auto;[^}]*display: inline-flex;/,
    );
    expect(ourCss).toMatch(/\.uro-player \.media-live-button::before \{[^}]*border-radius: 50%;/);
    expect(ourCss).toMatch(
      /\.uro-player \.media-live-button\[data-live-edge\]::before \{[^}]*background-color: var\(--media-live-color\);/,
    );
    expect(livePlayer).not.toMatch(/^import ".*\.css";$/m);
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

  /** Our rules for the player where a finger taps: the body of that media query. */
  const touchRules = () =>
    /@media \(width < 48rem\), \(pointer: coarse\) \{\n((?: {2}.*\n|\n)*)\}/.exec(ourCss)?.[1] ??
    "";

  it("squares the player's corners below md, through the variable the skin rounds it with", () => {
    expect(skinCss).toMatch(
      /\.media-container[^{]*\{[^}]*border-radius: var\(--media-video-border-radius\)/,
    );
    expect(phoneRules()).toMatch(/--media-video-border-radius: 0;/);
  });

  // Where a finger taps, a play/pause button sits over the middle of the picture, coming and going
  // with the controls: the skin's own center play button, which it hides once playback starts
  // through these two variables. A phone on its side and a tablet are wider than `md`, so the rule
  // goes by the pointer too; a desktop's mouse plays and pauses by a click anywhere.
  it("keeps the skin's center play button once playing, below md and on any touchscreen", () => {
    expect(skinCss).toMatch(
      /\.video-controls-center-play\[data-started\][^{]*\{[^}]*pointer-events: var\(--media-center-play-started-pointer-events, none\)[^}]*opacity: var\(--media-center-play-started-opacity, 0\)/,
    );
    expect(touchRules()).toMatch(/\.uro-player \{\s*--media-center-play-started-opacity: 1;\s*\}/);
    // The square corners are the edge-to-edge player's alone.
    expect(touchRules()).not.toMatch(/border-radius/);
  });

  // The skin makes the button's presses `!important` through its variable, over its own rule that a
  // hidden button takes none: always on, a tap in the middle to show the controls would pause.
  it("takes presses on the center play button only while the controls show", () => {
    expect(touchRules()).toMatch(
      /\.uro-player\[data-controls-visible\] \{\s*--media-center-play-started-pointer-events: auto;\s*\}/,
    );
    expect(ourCss.match(/--media-center-play-started-pointer-events: auto;/g)).toHaveLength(1);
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

  // The skin floats the control bar half a spacing in from the picture's edges (two from a 42rem
  // player). A click in that margin fell through to the video, whose tap pauses. The bar is
  // `data-interactive`, which taps leave alone, so its hit area reaches the edges by those offsets.
  describe("leaves no margin around the control bar for a click to pause through", () => {
    const at = (n: string) => `calc\\(var\\(--media-spacing\\) \\* ${n}\\)`;

    it("floats the bar where the skin does", () => {
      expect(skinCss).toMatch(
        new RegExp(
          `\\.video-controls-content \\{\\s*inset-inline: ${at("\\.5")};\\s*bottom: ${at("\\.5")};`,
        ),
      );
      expect(skinCss).toMatch(
        new RegExp(
          `@container media-root \\(width >= 42rem\\) \\{\\s*:where\\([^)]*\\) \\.video-controls-content \\{\\s*inset-inline: ${at("2")};\\s*bottom: ${at("2")};`,
        ),
      );
    });

    it.each(["dev", "default"] as const)("the bar is one taps leave alone (%s build)", (build) => {
      expect(liveFile(build, "ui/controls/content.js")).toContain('"data-interactive": ""');
    });

    it("reaches the picture's edges from the bar", () => {
      expect(ourCss).toMatch(
        new RegExp(
          `\\.uro-player \\.video-controls-content::after \\{[^}]*z-index: -1;[^}]*inset: 0 ${at("-0\\.5")} ${at("-0\\.5")};`,
        ),
      );
      expect(ourCss).toMatch(
        new RegExp(
          `@container media-root \\(width >= 42rem\\) \\{\\s*\\.uro-player \\.video-controls-content::after \\{[^}]*inset: 0 ${at("-2")} ${at("-2")};`,
        ),
      );
    });
  });

  // QualityMenu dresses itself in the skin's menu classes, so it looks like the skin's own.
  it("dresses the Quality menu only in class names the shipped skin still has", () => {
    const used = [...new Set(qualityMenu.match(/media-[a-z-]+/g) ?? [])];
    expect(used.length).toBeGreaterThan(8);
    expect(used.filter((cls) => !skinCss.includes(`.${cls}`))).toEqual([]);
  });
});

describe("the phones' mini player in player.css", () => {
  // MiniPlayer marks the bar `data-controls` while it isn't playing (miniPlayer.test.tsx). Only the
  // icon fades: its button, over the whole picture, still takes the press.
  it("fades its play button 2 s after it plays, the time the player's own controls stay", () => {
    const phone = ourCss.slice(ourCss.lastIndexOf("@media (width < 48rem) {"));
    expect(phone).toMatch(
      /\.uro-mini:not\(\[data-controls\], :has\(:focus-visible\)\) button > \.uro-mini-control \{\s*animation: uro-mini-fade 0\.15s 2s ease-out forwards;\s*\}/,
    );
    // A mouse on the bar, in a narrow window, keeps it. Never by `:hover` alone, which a tap leaves.
    expect(phone).toMatch(
      /@media \(hover: hover\) \{\s*\.uro-mini:hover button > \.uro-mini-control \{\s*animation: none;/,
    );
    expect(ourCss).toMatch(/@keyframes uro-mini-fade \{\s*to \{\s*opacity: 0;\s*\}\s*\}/);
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
    "shows the Live button just before the settings button while the video skin plays live (%s build)",
    (build) => {
      expect(presetFile(build, "live-mode.js")).toMatch(
        /const VideoLiveMode = createContext\(false\);[\s\S]*export \{ VideoLiveMode \}/,
      );
      const controls = skinFile(build, "neutral-video/layout/controls.js");
      expect(controls).toContain(
        'import { VideoLiveMode } from "../../../../presets/video/live-mode.js";',
      );
      expect(controls).toMatch(
        /function LiveSlot\(\) \{\s*return useContext\(VideoLiveMode\) \? \/\* @__PURE__ \*\/ jsx\(LiveButton, \{\}\) : null;/,
      );
      expect(controls).toMatch(/t10,\s*\/\* @__PURE__ \*\/ jsx\(LiveSlot, \{\}\),\s*t11,/);
    },
  );

  it.each(["dev", "default"] as const)(
    "takes no mouse click to pause while the video skin plays live (%s build)",
    (build) => {
      const g = gestures(build);
      expect(g).toContain("const live = useContext(VideoLiveMode);");
      expect(g).toMatch(
        /live \? null : \/\* @__PURE__ \*\/ jsx\(Gesture, \{\s*disabled,\s*type: "tap",\s*action: "togglePaused",\s*pointer: "mouse",/,
      );
    },
  );

  it.each(["dev", "default"] as const)(
    "leaves the live skin, which nothing plays in any more, as shipped (%s build)",
    (build) => {
      for (const path of [
        "internal/skins/neutral-live-video/layout/controls.js",
        "internal/skins/shared/skins/shared/live-video/behaviors/gestures.js",
      ]) {
        expect(liveFile(build, path)).not.toContain("uroboros");
      }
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
