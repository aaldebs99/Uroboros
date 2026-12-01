/**
 * Fullscreen on an iPhone, which has no element fullscreen, not even in the home-screen app: Video.js
 * hands the video to iOS's own player instead, which shows none of the player's controls and pauses
 * the video a beat after it closes.
 *
 * - In the home-screen app, where there is no browser interface around the page, the player fills
 *   the screen instead ("fill": patches/@videojs__core.patch turns fullscreen into the container's
 *   `data-uro-fill`, which player.css makes the whole screen), its own controls and all.
 * - In a Safari tab, whose bars would stay, iOS's own player stays ("native"), and playback it
 *   paused as it closed goes on (`resumeAfterSystemFullscreen`).
 * - Anywhere with element fullscreen (desktop, Android, iPad): null, as before.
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

/** How long after iOS's player closes the pause it makes has landed. */
const RESUME_AFTER_MS = 500;
/** A pause this close before the close (or after it) is iOS's own, not the viewer's. */
const EXIT_WINDOW_MS = 250;

/**
 * Plays `v` again (`play`) when iOS's own player paused it as it closed: only a video that was
 * playing as it went fullscreen, and only a pause landing around the close, so one the viewer made
 * inside iOS's player stays. iOS pauses a beat after its events fire, so this looks again a moment
 * later. Returns the stop.
 */
export function resumeAfterSystemFullscreen(v: HTMLVideoElement, play: () => void): () => void {
  const media = v as HTMLVideoElement & {
    webkitPresentationMode?: string;
    webkitDisplayingFullscreen?: boolean;
  };
  let inFullscreen = false;
  let playingAtEntry = false;
  let lastPause = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const full = () =>
    media.webkitPresentationMode === "fullscreen" || media.webkitDisplayingFullscreen === true;
  const onPause = () => {
    lastPause = Date.now();
  };
  const onChange = () => {
    if (full()) {
      if (!inFullscreen) playingAtEntry = !v.paused;
      inFullscreen = true;
      return;
    }
    if (!inFullscreen) return;
    inFullscreen = false;
    if (!playingAtEntry) return;
    const closedAt = Date.now();
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (v.paused && lastPause >= closedAt - EXIT_WINDOW_MS) play();
    }, RESUME_AFTER_MS);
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
