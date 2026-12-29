/** What the mini player shows of the player: its name, and where and whether it plays. */
export interface PlaybackStatus {
  title: string | null;
  /** Why it isn't playing, for a stream that is starting, failed or over. */
  note: string | null;
  paused: boolean;
  position: number;
  /** Null for a live stream, or until it is known: no progress line. */
  duration: number | null;
}

const NOTHING: PlaybackStatus = {
  title: null,
  note: null,
  paused: true,
  position: 0,
  duration: null,
};

/**
 * The player's status, outside React's state: it changes with every time update, which only the
 * mini player follows (`useSyncExternalStore`).
 */
export class StatusStore {
  #now = NOTHING;
  readonly #listeners = new Set<() => void>();

  readonly get = (): PlaybackStatus => this.#now;

  readonly subscribe = (fn: () => void): (() => void) => {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  };

  set(change: Partial<PlaybackStatus>): void {
    this.#now = { ...this.#now, ...change };
    for (const fn of this.#listeners) fn();
  }

  reset(): void {
    this.set(NOTHING);
  }
}
