/**
 * This browser, as the person's other devices tell it apart (docs/library.md "Mini player"): an id
 * it makes up and keeps, and the playback it last left paused, which it isn't offered again.
 */
const DEVICE_KEY = "uroboros-device";
const LEFT_KEY = "uroboros-left-playing";

/** The id while storage is unavailable: this page's own. */
let unsaved: string | null = null;

function newId(): string {
  // Not randomUUID, which a page over plain HTTP doesn't have.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function deviceId(): string {
  try {
    const kept = localStorage.getItem(DEVICE_KEY);
    if (kept !== null && kept !== "") return kept;
    const id = unsaved ?? newId();
    localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    unsaved ??= newId();
    return unsaved;
  }
}

/** The playback (its claim) this browser last left paused, or null. */
export function leftPlaying(): string | null {
  try {
    return localStorage.getItem(LEFT_KEY);
  } catch {
    return null;
  }
}

export function leavePlaying(claim: string): void {
  try {
    localStorage.setItem(LEFT_KEY, claim);
  } catch {
    // Blocked storage: it is offered again after a reload.
  }
}
