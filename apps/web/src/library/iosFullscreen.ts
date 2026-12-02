/**
 * Fullscreen on an iPhone, which has no element fullscreen, not even in the home-screen app. Video.js
 * would hand the video to iOS's own player, which shows none of the player's controls, and WebKit
 * pauses the video when that player is closed with its X (`DoneButtonTapped`); no page can stop that.
 *
 * - In the home-screen app, where no browser bars surround the page, the player fills the screen
 *   instead ("fill": patches/@videojs__core.patch turns fullscreen into the container's
 *   `data-uro-fill`, which player.css makes the whole screen), its own controls and all, so nothing
 *   pauses. `coverScreenWhileFilling` takes the page past the notch, and blacks the status bar's strip.
 * - In a Safari tab, whose bars would stay, iOS's own player stays ("native"), and playback starts
 *   again as it closes (`resumeAfterSystemFullscreen`).
 * - Anywhere with element fullscreen (desktop, Android, iPad): null, none of this.
 */
export type PhoneFullscreen = "fill" | "native" | null;

interface Env {
  doc: Document;
  win: Window;
}

/** What fullscreen is here (see above). */
export function phoneFullscreen(env: Env = { doc: document, win: window }): PhoneFullscreen {
  const doc = env.doc as Document & { webkitFullscreenEnabled?: boolean };
  if (doc.fullscreenEnabled || doc.webkitFullscreenEnabled === true) return null;
  if (typeof HTMLVideoElement === "undefined") return null;
  const video = HTMLVideoElement.prototype as unknown as { webkitSetPresentationMode?: unknown };
  if (typeof video.webkitSetPresentationMode !== "function") return null;
  const nav = env.win.navigator as Navigator & { standalone?: boolean };
  const standalone =
    env.win.matchMedia("(display-mode: standalone)").matches || nav.standalone === true;
  return standalone ? "fill" : "native";
}

/** The status bar's strip over a filling player, in portrait, where iOS tints it the theme color. */
const FILL_THEME = "#000000";

/**
 * While `container` fills the screen (its `data-uro-fill`, told by `uro-fillchange`), the page
 * reaches the screen's edges: `viewport-fit=cover` on the viewport tag, or iOS keeps the page clear
 * of the notch in landscape and the fill stops short of it, with bands beside the picture. Only
 * then: always on, the app's own bars would run under the notch. And the theme color goes black,
 * for the status bar's strip in portrait. Both come back as it leaves, or as this stops (the
 * player gone, or its video swapped). Returns the stop.
 */
export function coverScreenWhileFilling(container: HTMLElement): () => void {
  let undo: (() => void) | null = null;
  const cover = () => {
    const changed: [HTMLMetaElement, string][] = [];
    const set = (name: string, content: (was: string) => string) => {
      const tag = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
      if (tag === null) return;
      changed.push([tag, tag.content]);
      tag.content = content(tag.content);
    };
    set("viewport", (was) => `${was}, viewport-fit=cover`);
    set("theme-color", () => FILL_THEME);
    return () => {
      for (const [tag, was] of changed) tag.content = was;
    };
  };
  const sync = () => {
    const filling = container.hasAttribute("data-uro-fill");
    if (filling && undo === null) undo = cover();
    if (!filling && undo !== null) {
      undo();
      undo = null;
    }
  };
  container.addEventListener("uro-fillchange", sync);
  // Started on a player already filling (a stream's reload swaps the video, the fill stays).
  sync();
  return () => {
    container.removeEventListener("uro-fillchange", sync);
    undo?.();
    undo = null;
  };
}

/** How long after iOS's player closes the pause it makes has landed. */
const RESUME_AFTER_MS = 500;
/** A pause this soon after the close is iOS's own too: it plays again a moment after that one. */
const EXIT_WINDOW_MS = 1500;

/**
 * Plays `v` (`play`) as iOS's own player closes, whatever happened inside it (a pause made there
 * too), unless it ended there. iOS pauses a beat after its events fire, so this looks a moment
 * later, and again a moment after a pause that lands soon after the close. Returns the stop.
 */
export function resumeAfterSystemFullscreen(v: HTMLVideoElement, play: () => void): () => void {
  const media = v as HTMLVideoElement & {
    webkitPresentationMode?: string;
    webkitDisplayingFullscreen?: boolean;
  };
  let inFullscreen = false;
  let closedAt = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const full = () =>
    media.webkitPresentationMode === "fullscreen" || media.webkitDisplayingFullscreen === true;
  const playSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (v.paused && !v.ended) play();
    }, RESUME_AFTER_MS);
  };
  const onPause = () => {
    if (!inFullscreen && Date.now() - closedAt < EXIT_WINDOW_MS) playSoon();
  };
  const onChange = () => {
    if (full()) {
      inFullscreen = true;
      return;
    }
    if (!inFullscreen) return;
    inFullscreen = false;
    closedAt = Date.now();
    playSoon();
  };
  const changes = ["webkitpresentationmodechanged", "webkitbeginfullscreen", "webkitendfullscreen"];
  v.addEventListener("pause", onPause);
  for (const e of changes) v.addEventListener(e, onChange);
  return () => {
    clearTimeout(timer);
    v.removeEventListener("pause", onPause);
    for (const e of changes) v.removeEventListener(e, onChange);
  };
}
