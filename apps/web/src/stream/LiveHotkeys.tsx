import { Hotkey } from "@videojs/react";
import { usePlayer } from "@videojs/react/live-video";

import { useFocusInOverlay } from "@/library/focusInOverlay";
import { ARROW_SEEK_SECONDS, Shortcut } from "@/library/PlayerHotkeys";

import { liveTarget } from "./LiveTimeline";

/** How far `j` and `l` seek, as in a video. */
const STEP_SECONDS = 10;

/** Our seeks: `j`/`l` 10 s and the arrows 5 s, back and forward. */
const SEEKS = [
  { keys: "j", value: -STEP_SECONDS },
  { keys: "l", value: STEP_SECONDS },
  { keys: "ArrowLeft", value: -ARROW_SEEK_SECONDS },
  { keys: "ArrowRight", value: ARROW_SEEK_SECONDS },
] as const;

/**
 * The live skin's own shortcuts (its LiveVideoHotkeys, in @videojs/react's internal/skins/shared),
 * copied here so they also work page-wide, as a video's do.
 */
const SKIN_SHORTCUTS = [
  { keys: "Space", action: "togglePaused" },
  { keys: "k", action: "togglePaused" },
  { keys: "m", action: "toggleMuted" },
  { keys: "ArrowUp", action: "volumeStep" },
  { keys: "ArrowDown", action: "volumeStep" },
  { keys: "f", action: "toggleFullscreen" },
  { keys: "c", action: "toggleSubtitles" },
  { keys: "i", action: "togglePictureInPicture" },
] as const;

/**
 * A live stream's keys on top of its skin's (docs/streams.md), which has none that seek: `j`/`l`
 * seek 10 s and the arrows 5 s within the replay window, as in a video, and a seek that lands
 * within a second of where live plays, or past it, goes live (`liveTarget`, as the replay bar).
 * All of them, the skin's too, also work page-wide, as a video's do (`PlayerHotkeys`): the player's
 * own binding handles a key pressed inside it and marks it handled, which the document's then
 * skips, and while the focus is in a dialog, the nav drawer or a menu the page-wide copies are off.
 * A key the focused replay bar took (its own arrows) is left to it.
 *
 * Renders nothing; it must sit inside the skin, whose container the hotkeys listen on.
 */
export function LiveHotkeys() {
  const store = usePlayer();
  const overlay = useFocusInOverlay();
  const seekBy = (delta: number) => {
    const { seekable, liveEdgeStart, currentTime } = store.state;
    const first = seekable[0];
    const last = seekable.at(-1);
    if (first === undefined || last === undefined) return;
    const span = { start: first[0], edge: last[1] };
    void store.seek(liveTarget(currentTime + delta, span, liveEdgeStart));
  };
  return (
    <>
      {(["player", "document"] as const).flatMap((target) =>
        SEEKS.map((seek) => (
          <Shortcut
            key={`${target}:${seek.keys}`}
            keys={seek.keys}
            action="seekStep"
            value={seek.value}
            target={target}
            disabled={target === "document" && overlay}
            run={() => {
              seekBy(seek.value);
            }}
          />
        )),
      )}
      {SKIN_SHORTCUTS.map((shortcut) => (
        <Hotkey key={shortcut.keys} {...shortcut} target="document" disabled={overlay} />
      ))}
    </>
  );
}
