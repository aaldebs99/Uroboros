/**
 * Fullscreen on an iPhone, which has no element fullscreen, not even in the home-screen app: Video.js
 * hands the video to iOS's own player, which shows none of the player's controls and pauses the
 * video a beat after it closes. Nothing of ours can take its place cleanly: a page can only cover
 * its viewport, which leaves the status bar and, in landscape, the notch's sides to the page. So
 * iOS's player stays, in a Safari tab and the app alike, and playback starts again as it closes
 * (`resumeAfterSystemFullscreen`). Desktop, Android and iPad have element fullscreen: none of this.
 */

/** An iPhone: no element fullscreen, while the video has iOS's own player. */
export function usesIosPlayer(env: { doc: Document } = { doc: document }): boolean {
  const doc = env.doc as Document & { webkitFullscreenEnabled?: boolean };
  if (doc.fullscreenEnabled || doc.webkitFullscreenEnabled === true) return false;
  if (typeof HTMLVideoElement === "undefined") return false;
  const video = HTMLVideoElement.prototype as unknown as { webkitSetPresentationMode?: unknown };
  return typeof video.webkitSetPresentationMode === "function";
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
