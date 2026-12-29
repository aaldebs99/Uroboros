import { Hotkey, useHotkey } from "@videojs/react";
import { usePlayer } from "@videojs/react/video";
import { type RefObject, useEffect, useRef } from "react";

import { useInMini } from "@/playback/context";

import { useFocusInOverlay } from "./focusInOverlay";

/** How far the arrow keys seek. */
export const ARROW_SEEK_SECONDS = 5;
/** How far `j` and `l` seek, as the skin's own do. */
export const STEP_SECONDS = 10;
/** One frame until the video has shown two consecutive ones to measure. */
export const DEFAULT_FRAME_SECONDS = 1 / 30;

/**
 * The skin's own shortcuts (its PlaybackHotkeys and VideoHotkeys, in @videojs/react's
 * internal/skins/shared), less those that seek, which are ours: copied here so they also work
 * page-wide. The step and direction come from the key, as in the skin.
 */
const SKIN_SHORTCUTS = [
  { keys: "Space", action: "togglePaused" },
  { keys: "k", action: "togglePaused" },
  { keys: "m", action: "toggleMuted" },
  { keys: "f", action: "toggleFullscreen" },
  { keys: "c", action: "toggleSubtitles" },
  { keys: "i", action: "togglePictureInPicture" },
  { keys: "ArrowUp", action: "volumeStep" },
  { keys: "ArrowDown", action: "volumeStep" },
  { keys: ">", action: "speedUp" },
  { keys: "<", action: "speedDown" },
] as const;

/** What a key's seek reads of the player: where it plays, its length, what is seekable, live. */
export interface SeekState {
  readonly currentTime: number;
  readonly duration: number;
  readonly seekable: readonly (readonly [number, number])[];
  /** Where live begins: a live stream's store only (library/playerStore.ts). */
  readonly liveEdgeStart?: number;
}

/** The player's store, as far as a seek needs it. */
export interface SeekStore {
  readonly state: SeekState;
  seek(time: number): unknown;
}

/**
 * How the keys seek (the arrows, `j`/`l`, `0`-`9`, Home/End, the frame steps): the span they move
 * within and where playback is on it, null with nothing to seek, and how a seek to a spot inside it
 * lands. A video's own length (`fileSeeks`); a live stream's replay window (stream/LiveTimeline.tsx);
 * a video on demand's whole video, seeking or jumping as its timeline does (stream/OnDemandPlayer.tsx).
 */
export interface SeekPolicy {
  span(store: SeekStore): { min: number; max: number; at: number } | null;
  seek(at: number, store: SeekStore): void;
}

/** A video's: its own length, unknown until it has one (no shares to seek to then). */
export const fileSeeks: SeekPolicy = {
  span: ({ state }) => ({
    min: 0,
    max: Number.isFinite(state.duration) && state.duration > 0 ? state.duration : Infinity,
    at: state.currentTime,
  }),
  seek: (at, store) => {
    void store.seek(at);
  },
};

/** Our shortcuts: every one that seeks, so each goes through the seek policy. */
const OURS = [
  { keys: "ArrowRight", action: "seekStep", value: ARROW_SEEK_SECONDS },
  { keys: "ArrowLeft", action: "seekStep", value: -ARROW_SEEK_SECONDS },
  { keys: "l", action: "seekStep", value: STEP_SECONDS },
  { keys: "j", action: "seekStep", value: -STEP_SECONDS },
  ...Array.from({ length: 10 }, (_, d) => ({
    keys: String(d),
    action: "seekToPercent" as const,
    value: d * 10,
  })),
  { keys: "Home", action: "seekToPercent", value: 0 },
  { keys: "End", action: "seekToPercent", value: 100 },
  { keys: ",", action: "frameStep", value: -1 },
  { keys: ".", action: "frameStep", value: 1 },
] as const;

/**
 * The length of one frame, measured from consecutive presented frames
 * (`requestVideoFrameCallback`); `DEFAULT_FRAME_SECONDS` until then, or where the API is missing.
 */
function useFrameLength(video: RefObject<HTMLVideoElement | null>): RefObject<number> {
  const frame = useRef(DEFAULT_FRAME_SECONDS);
  useEffect(() => {
    const v = video.current;
    if (v === null || !("requestVideoFrameCallback" in v)) return;
    let last: { mediaTime: number; presentedFrames: number } | null = null;
    let shortest = Infinity;
    let handle = 0;
    const onFrame: VideoFrameRequestCallback = (_now, meta) => {
      // Only frames presented back to back measure one frame; a seek or a dropped frame doesn't.
      if (last !== null && meta.presentedFrames === last.presentedFrames + 1) {
        const delta = meta.mediaTime - last.mediaTime;
        if (delta > 1 / 240 && delta < shortest) {
          shortest = delta;
          frame.current = delta;
        }
      }
      last = { mediaTime: meta.mediaTime, presentedFrames: meta.presentedFrames };
      handle = v.requestVideoFrameCallback(onFrame);
    };
    handle = v.requestVideoFrameCallback(onFrame);
    return () => {
      v.cancelVideoFrameCallback(handle);
    };
  }, [video]);
  return frame;
}

/**
 * The player's own shortcuts, on top of the skin's (Space and `k` play and pause, `m`, `f`, `c`,
 * `i`, `<`/`>`), and beside Enter, which HighlightJump binds while there is a highlight ahead:
 *
 * - every key that seeks is ours, so it goes through the seek policy (`fileSeeks` for a video): the
 *   arrows 5 s, `j`/`l` 10 s, `0`-`9` and Home/End to a share of the span. The skin binds them too,
 *   but the hotkey coordinator runs only the first matching binding, in registration order, and
 *   these register first: they render as the skin's children, ahead of its own hotkeys.
 *   `Player.test.tsx` pins that.
 * - `,` and `.` pause and step one frame back or forward.
 * - all of them work page-wide, as on YouTube's watch page, so a click on the description or a
 *   suggestion doesn't take them away: each also binds with `target: "document"`. The player's
 *   own binding handles a key pressed inside it first and marks it handled, which the
 *   document's then skips, so nothing fires twice. Typing in a field and Space or Enter on a
 *   button or link stay theirs (the coordinator skips those), and while the focus is in a dialog,
 *   the nav drawer or a menu, or while it plays in the mini player, the page-wide copies are off.
 *
 * Renders nothing; it must sit inside the skin, whose container the hotkeys listen on.
 */
export function PlayerHotkeys({
  video,
  seekPolicy = fileSeeks,
}: {
  video: RefObject<HTMLVideoElement | null>;
  seekPolicy?: SeekPolicy | undefined;
}) {
  const store = usePlayer();
  const frame = useFrameLength(video);
  // In the mini player the page behind it has the keys.
  const mini = useInMini();
  const overlay = useFocusInOverlay() || mini;
  const seeks = store as unknown as SeekStore;
  const seekBy = (delta: number) => {
    const span = seekPolicy.span(seeks);
    if (span === null) return;
    seekPolicy.seek(Math.min(Math.max(span.min, span.at + delta), span.max), seeks);
  };
  const seekToShare = (percent: number) => {
    const span = seekPolicy.span(seeks);
    if (span === null || !Number.isFinite(span.max)) return;
    seekPolicy.seek(span.min + ((span.max - span.min) * percent) / 100, seeks);
  };
  const run = ({ action, value }: (typeof OURS)[number]) => {
    if (action === "seekStep") seekBy(value);
    else if (action === "seekToPercent") seekToShare(value);
    else {
      store.pause();
      seekBy(value * frame.current);
    }
  };
  return (
    <>
      {(["player", "document"] as const).flatMap((target) =>
        OURS.map((shortcut) => (
          <Shortcut
            key={`${target}:${shortcut.keys}`}
            {...shortcut}
            target={target}
            disabled={target === "document" && overlay}
            run={() => {
              run(shortcut);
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

/** One of our own shortcuts, bound on `target`: a component, so a list of them can render. */
export function Shortcut({
  keys,
  action,
  value,
  target,
  disabled,
  run,
}: {
  keys: string;
  action: "seekStep" | "seekToPercent" | "frameStep";
  value: number;
  target: "player" | "document";
  disabled: boolean;
  run: () => void;
}) {
  useHotkey({ keys, action, value, target, disabled, onActivate: run });
  return null;
}
