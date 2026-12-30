import type { ReactElement, ReactNode } from "react";

/**
 * The watch page's player in tests, as `vi.mock("./Player", () => import("@/test/fakePlayer"))`:
 * jsdom plays nothing and has no Video.js menus to open, so it shows what the page gave it as
 * attributes, offers the settings menu's Quality choices and Stats row as buttons, shows the
 * overlay, and has buttons for a moment played and for a failure to play.
 */

/** The settings slot's content (PlayerSettings), read for its Quality choices and Stats row. */
type Settings = ReactElement<{
  quality: { options: { value: string; label: string }[]; onChange: (v: string) => void } | null;
  onStats: () => void;
}>;

export function Player(props: {
  src: string;
  title: string;
  hls?: { native: boolean };
  start: number;
  autoPlay?: boolean;
  seek: { time: number; pause?: boolean } | null;
  subtitles: { lang: string }[];
  settings?: Settings;
  overlay?: ReactNode;
  onTime: (at: number, duration: number) => void;
  onError?: () => void;
  /** The page's clip control (the Clip button), and a range only to show. */
  clip?: { value: { start: number; end: number } | null } | undefined;
  range?: { start: number; end: number } | null;
  /** A saved clip played on its own: the timeline the player shows. */
  clipWindow?: { start: number; end: number } | null;
  onVideo?: (video: HTMLVideoElement | null) => void;
}) {
  return (
    <div
      data-testid="player"
      data-src={props.src}
      data-hls={props.hls === undefined ? "" : props.hls.native ? "native" : "mse"}
      data-start={String(props.start)}
      data-autoplay={String(props.autoPlay ?? false)}
      data-seek={props.seek === null ? "" : String(props.seek.time)}
      data-seek-pause={props.seek?.pause === true ? "true" : ""}
      data-subs={props.subtitles.map((s) => s.lang).join(",")}
      data-clip={props.clip === undefined ? "" : "on"}
      data-clip-range={
        props.clip?.value == null
          ? ""
          : `${String(props.clip.value.start)}-${String(props.clip.value.end)}`
      }
      data-range={
        props.range == null ? "" : `${String(props.range.start)}-${String(props.range.end)}`
      }
      data-window={
        props.clipWindow == null
          ? ""
          : `${String(props.clipWindow.start)}-${String(props.clipWindow.end)}`
      }
      data-title={props.title}
    >
      {props.settings?.props.quality?.options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => props.settings?.props.quality?.onChange(o.value)}
        >
          quality {o.label}
        </button>
      ))}
      <button type="button" onClick={() => props.settings?.props.onStats()}>
        stats
      </button>
      {props.overlay}
      <button
        type="button"
        onClick={() => {
          props.onTime(30, 596);
        }}
      >
        play to 0:30
      </button>
      <button
        type="button"
        onClick={() => {
          // A new source on the same element, before it loads: 0 of an unknown length.
          props.onTime(0, 0);
        }}
      >
        load a new source
      </button>
      <button
        type="button"
        onClick={() => {
          // The element, as the page's listeners see it: paused.
          const paused = {
            paused: true,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
          };
          props.onVideo?.(paused as unknown as HTMLVideoElement);
        }}
      >
        pause
      </button>
      <button type="button" onClick={() => props.onError?.()}>
        fail to play
      </button>
    </div>
  );
}
