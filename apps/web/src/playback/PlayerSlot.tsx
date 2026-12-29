import { useContext, useLayoutEffect, useRef } from "react";

import { StreamPlayback } from "@/stream/StreamPlayback";

import { type PageProps, type Playback, PlaybackContext } from "./context";
import { ItemPlayback } from "./ItemPlayback";
import { type PlaybackSource, sourceKey } from "./source";

/** The player of `source`, and what goes on with it. */
export function SourcePlayback({
  source,
  page,
}: {
  source: PlaybackSource;
  page: PageProps | null;
}) {
  return source.kind === "item" ? (
    <ItemPlayback source={source} page={page} />
  ) : (
    <StreamPlayback viewId={source.viewId} />
  );
}

/**
 * Where a watch page shows its player: the app's one player, moved here, which goes on in the mini
 * player as the page goes (docs/library.md "Mini player"). Outside the shell it is the page's own.
 */
export function PlayerSlot(p: { source: PlaybackSource; page: PageProps }) {
  const playback = useContext(PlaybackContext);
  if (playback === null) {
    return <SourcePlayback key={sourceKey(p.source)} source={p.source} page={p.page} />;
  }
  return <Slot {...p} playback={playback} />;
}

function Slot({
  source,
  page,
  playback,
}: {
  source: PlaybackSource;
  page: PageProps;
  playback: Playback;
}) {
  const slot = useRef<HTMLDivElement>(null);
  // Leaving runs as the page goes, before its own elements do.
  useLayoutEffect(() => {
    const el = slot.current;
    return () => {
      if (el !== null) playback.detach(el);
    };
  }, [playback]);
  // What the page plays and gives its player, as they are at each render.
  useLayoutEffect(() => {
    if (slot.current !== null) playback.attach(slot.current, source);
    playback.update(source, page);
  });
  return <div ref={slot} />;
}
