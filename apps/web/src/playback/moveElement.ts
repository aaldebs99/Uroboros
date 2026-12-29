/**
 * Moves the player's element into `parent` without stopping its video. `moveBefore` keeps all of its
 * state; elsewhere it is taken out and put back in one go, which a media element plays through (it
 * only pauses if it is still out of the page a moment later), and one that paused all the same
 * plays on.
 */
export function moveElement(el: HTMLElement, parent: HTMLElement): void {
  if (el.parentElement === parent) return;
  const video = el.querySelector("video");
  const played = video !== null && !video.paused;
  if (!moveKeepingState(el, parent)) parent.append(el);
  if (!played) return;
  setTimeout(() => {
    // Not one taken away since (another player replaced it): it would play on unseen.
    if (video.isConnected && video.paused && !video.ended) {
      void Promise.resolve(video.play()).catch(() => undefined);
    }
  }, 0);
}

function moveKeepingState(el: HTMLElement, parent: HTMLElement): boolean {
  // Not in every browser, whatever its type says.
  if (!("moveBefore" in parent) || !el.isConnected || !parent.isConnected) return false;
  try {
    parent.moveBefore(el, null);
    return true;
  } catch {
    return false;
  }
}
