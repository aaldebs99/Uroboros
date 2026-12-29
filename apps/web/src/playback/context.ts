import type { ClipRange } from "@uroboros/contract";
import { createContext, useContext, useLayoutEffect } from "react";

import type { ClipControl } from "@/library/ClipControls";

import type { PlayingReporter } from "./reporter";
import type { PlaybackSource } from "./source";
import type { StatusStore } from "./status";

/** What a watch page gives its player while it shows it, which the mini player goes without. */
export interface PageProps {
  clip?: ClipControl | undefined;
  range?: ClipRange | null;
  seek: { time: number; pause?: boolean } | null;
  onTime?: (position: number, duration: number) => void;
}

/**
 * The app's one player (docs/library.md "Mini player"), as pages and the player itself reach it.
 * Stable for the shell's life. Null outside the shell (a public link), whose player is its page's.
 */
export interface Playback {
  /** A watch page opened: what else plays is over. */
  enter: (source: PlaybackSource) => void;
  /** Shows the player in `slot`: the one playing when it is what the page wants, else a new one. Again changes nothing. */
  attach: (slot: HTMLElement, source: PlaybackSource) => void;
  /** What the page showing the player gives it now. */
  update: (source: PlaybackSource, page: PageProps) => void;
  /** The page is going: a playing player goes on in the mini player, any other closes. */
  detach: (slot: HTMLElement) => void;
  /** Plays `source` in the mini player: resumed from another device, or a playlist's next. */
  play: (source: PlaybackSource) => void;
  /** It played to its end, or can't play: the mini player closes; a page keeps showing it. */
  finished: () => void;
  /** The person closed the mini player. */
  close: () => void;
  /** Whether the player shows on its page now, not in the mini player. */
  onPage: () => boolean;
  /** Plays or pauses the player. */
  toggle: () => void;
  status: StatusStore;
  reporter: PlayingReporter;
}

export const PlaybackContext = createContext<Playback | null>(null);

/** Whether what renders is the player in the mini player. */
export const MiniContext = createContext(false);
export const useInMini = () => useContext(MiniContext);

/** For a watch page: from its first render, whatever else plays is over. */
export function useEnterPlayback(source: PlaybackSource): void {
  const playback = useContext(PlaybackContext);
  // At each render: it changes nothing while what plays is the page's.
  useLayoutEffect(() => {
    playback?.enter(source);
  });
}
