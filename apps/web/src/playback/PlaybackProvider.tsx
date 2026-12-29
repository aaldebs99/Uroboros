import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { claimPlaying, clearPlaying, placePlaying } from "@/api/nowPlaying";
import { usePreferences } from "@/api/preferences";

import { MiniContext, type PageProps, type Playback, PlaybackContext } from "./context";
import { deviceId, leavePlaying } from "./device";
import { MiniPlayer } from "./MiniPlayer";
import { moveElement } from "./moveElement";
import { SourcePlayback } from "./PlayerSlot";
import { PlayingReporter } from "./reporter";
import { goesOn, type PlaybackSource } from "./source";
import { StatusStore } from "./status";

/** The player as it is: what it plays, and the page showing it (null: the mini player does). */
interface Now {
  /** Another number is another player, even of the same source. */
  n: number;
  source: PlaybackSource;
  slot: HTMLElement | null;
  page: PageProps | null;
}

/** The provider's workings, made once: every change goes through `set`, which React follows. */
class Controller implements Playback {
  readonly status = new StatusStore();
  readonly reporter = new PlayingReporter({
    claim: claimPlaying,
    place: placePlaying,
    clear: clearPlaying,
    deviceId,
    left: leavePlaying,
  });
  /** The player's element: moved between its page and the mini player, never made again. */
  readonly element = document.createElement("div");
  /** The mini player's picture; always in the page, so the player always has somewhere to go. */
  #frame: HTMLElement | null = null;
  /** Settings › Preferences: whether leaving a page keeps its player. */
  miniOn = true;
  #now: Now | null = null;
  #n = 0;
  readonly #show: (now: Now | null) => void;

  constructor(show: (now: Now | null) => void) {
    this.#show = show;
  }

  #set(now: Now | null): void {
    this.#now = now;
    this.element.inert = now?.slot == null;
    this.#show(now);
  }

  #start(source: PlaybackSource, slot: HTMLElement | null): void {
    if (this.#now !== null) this.reporter.leave();
    this.status.reset();
    const to = slot ?? this.#frame;
    if (to !== null) moveElement(this.element, to);
    this.#set({ n: ++this.#n, source, slot, page: null });
  }

  /** The player is gone; what it reported stays as its last report left it. */
  #stop(): void {
    this.reporter.leave();
    this.#set(null);
  }

  readonly setFrame = (frame: HTMLElement | null): void => {
    this.#frame = frame;
  };

  readonly enter = (source: PlaybackSource): void => {
    if (this.#now !== null && !goesOn(this.#now.source, source)) this.#stop();
  };

  readonly attach = (slot: HTMLElement, source: PlaybackSource): void => {
    if (this.#now === null || !goesOn(this.#now.source, source)) {
      this.#start(source, slot);
      return;
    }
    if (this.#now.slot === slot) return;
    moveElement(this.element, slot);
    this.#set({ ...this.#now, slot });
  };

  readonly update = (source: PlaybackSource, page: PageProps): void => {
    const now = this.#now;
    if (now === null) return;
    // The page's playlist, should it have opened what plays in another, or in none.
    const plays =
      now.source.kind === "item" && source.kind === "item"
        ? { ...now.source, queue: source.queue }
        : now.source;
    this.#set({ ...now, source: plays, page });
  };

  readonly detach = (slot: HTMLElement): void => {
    const now = this.#now;
    if (now === null || now.slot !== slot) return;
    const video = this.element.querySelector("video");
    const playing = video !== null && !video.paused && !video.ended;
    if (!playing || !this.miniOn || this.#frame === null) {
      this.#stop();
      return;
    }
    // Before React takes the page's own elements away, so the player never leaves the document.
    moveElement(this.element, this.#frame);
    this.#set({ ...now, slot: null, page: null });
  };

  readonly play = (source: PlaybackSource): void => {
    this.#start(source, null);
  };

  readonly finished = (): void => {
    if (this.#now !== null && this.#now.slot === null) this.#stop();
  };

  readonly close = (): void => {
    this.reporter.clear();
    this.#set(null);
  };

  readonly onPage = (): boolean => this.#now?.slot != null;

  readonly toggle = (): void => {
    const video = this.element.querySelector("video");
    if (video === null) return;
    if (video.paused) void Promise.resolve(video.play()).catch(() => undefined);
    else video.pause();
  };

  /** Settings › Preferences turned the mini player on or off: off closes one that shows. */
  setMiniOn(on: boolean): void {
    this.miniOn = on;
    this.reporter.enabled = on;
    if (!on && this.#now !== null && this.#now.slot === null) this.#stop();
  }
}

/**
 * The app's one player (docs/library.md "Mini player"): it plays on its watch page (`PlayerSlot`)
 * and goes on in the mini player as the person moves around the app. It renders into an element of
 * its own, which moves between the two, so the video never stops or loads again.
 */
export function PlaybackProvider({ children }: { children: ReactNode }) {
  const [now, setNow] = useState<Now | null>(null);
  const [playback] = useState(() => new Controller(setNow));
  const miniOn = usePreferences().data?.miniPlayer ?? true;
  useEffect(() => {
    playback.setMiniOn(miniOn);
  }, [playback, miniOn]);
  useEffect(() => {
    const flush = () => {
      playback.reporter.flush();
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
    };
  }, [playback]);
  const mini = now !== null && now.slot === null;
  return (
    <PlaybackContext.Provider value={playback}>
      {children}
      <MiniPlayer
        source={mini ? now.source : null}
        idle={now === null}
        on={miniOn}
        frame={playback.setFrame}
      />
      {now === null
        ? null
        : createPortal(
            <MiniContext.Provider value={mini}>
              <SourcePlayback key={now.n} source={now.source} page={now.page} />
            </MiniContext.Provider>,
            playback.element,
          )}
    </PlaybackContext.Provider>
  );
}
