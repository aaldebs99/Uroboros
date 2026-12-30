import { type RefObject, useEffect } from "react";

/**
 * Drops a media element's download once the element is gone from the page. Taking it out of the
 * document only pauses it: the browser keeps its request open, with megabytes of the file waiting
 * unread, until the element is garbage-collected. Everything the app asks for shares one HTTP/2
 * connection, which stops when too much waits on it, so a few previews left like that would keep
 * the next video from starting.
 */
function release(v: HTMLVideoElement): void {
  // One still there was only moved (playback/moveElement.ts), or React StrictMode ran its effects
  // twice. A blob: source is hls.js's, which ends its own requests.
  if (v.isConnected || v.getAttribute("src")?.startsWith("blob:") === true) return;
  v.removeAttribute("src");
  v.load();
}

/** Releases `video`'s element when it goes, or when another `mediaKey` puts a new one in its place. */
export function useReleasedMedia(
  video: RefObject<HTMLVideoElement | null>,
  mediaKey?: string,
): void {
  useEffect(() => {
    const v = video.current;
    if (v === null) return;
    return () => {
      setTimeout(() => {
        release(v);
      }, 0);
    };
  }, [video, mediaKey]);
}
