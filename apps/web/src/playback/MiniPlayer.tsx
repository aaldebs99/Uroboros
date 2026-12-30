import { Link, useRouterState } from "@tanstack/react-router";
import { LoaderCircle, Maximize2, Pause, Play, X } from "lucide-react";
import { type CSSProperties, type ReactNode, useContext, useSyncExternalStore } from "react";

import { formatDuration } from "@/downloads/format";
import { DESKTOP_QUERY, useMediaQuery } from "@/lib/media";
import { KEEP_PLACE_WHEN_LOCKED } from "@/lib/scrollLock";
import { cn } from "@/lib/utils";
import { isWatchPage } from "@/nav";

import { type Playback, PlaybackContext } from "./context";
import type { MiniCorner } from "./miniCorner";
import { MiniResize, useMiniWidth } from "./MiniResize";
import { type PlaybackSource, searchOf } from "./source";
import { useMiniDrag } from "./useMiniDrag";
import { useOffer } from "./useOffer";
import { useSwipeAway } from "./useSwipeAway";

/** What the mini player shows: a player, or one to go on with from another device. */
interface Shown {
  title: string;
  note: string | null;
  position: number;
  duration: number | null;
  /** Over the picture while there is no player: another device's thumbnail, or none. */
  still: { thumbnailUrl: string | null } | null;
  /** The button over the picture. */
  toggle: { label: string; icon: "play" | "pause" | "busy"; disabled: boolean; press: () => void };
  /** Its page: a player's own, or a press that goes on with it there. */
  page: PlaybackSource | (() => void);
  close: () => void;
}

const noSubscribe = () => () => undefined;

function usePlaying(playback: Playback | null, source: PlaybackSource | null): Shown | null {
  const status = useSyncExternalStore(
    playback?.status.subscribe ?? noSubscribe,
    // Only while it shows: on its page the player's every time update is nothing to this.
    () => (source === null ? null : (playback?.status.get() ?? null)),
  );
  if (playback === null || source === null || status === null) return null;
  const loading = status.title === null;
  return {
    title: status.title ?? "Loading…",
    note: status.note,
    position: status.position,
    duration: status.duration,
    still: null,
    toggle: {
      label: status.paused ? "Play" : "Pause",
      icon: loading ? "busy" : status.paused ? "play" : "pause",
      disabled: loading || status.note !== null,
      press: playback.toggle,
    },
    page: source,
    close: playback.close,
  };
}

function useOffered(open: boolean, watching: boolean): Shown | null {
  const { offer, busy, resume, dismiss } = useOffer(open, watching);
  if (offer === null) return null;
  const live = offer.source.kind === "stream" && offer.source.live;
  return {
    title: offer.title,
    note: live ? "Watch live here" : "Resume here",
    position: offer.position,
    duration: offer.duration,
    still: { thumbnailUrl: offer.thumbnailUrl },
    toggle: {
      label: `Resume ${offer.title}`,
      icon: busy ? "busy" : "play",
      disabled: busy,
      press: () => {
        resume("mini");
      },
    },
    page: () => {
      resume("page");
    },
    close: dismiss,
  };
}

/** How far it is: along the picture's bottom (the bar's top on phones) while no timeline shows. */
function Progress({ position, duration }: { position: number; duration: number | null }) {
  if (duration === null) return null;
  const share = Math.min(1, position / duration);
  return (
    <div
      className="uro-mini-progress pointer-events-none absolute inset-x-0 h-0.75 bg-overlay-foreground/25 max-md:top-0 md:bottom-0"
      aria-hidden
    >
      <div className="h-full bg-primary" style={{ width: `${String(share * 100)}%` }} />
    </div>
  );
}

/**
 * The picture's button: a press anywhere on it plays or pauses, its icon in the middle. It stops
 * short of the player's timeline under it (over it on phones), which takes its own presses.
 */
function Toggle({ label, icon, disabled, press }: Shown["toggle"]) {
  const Icon = icon === "busy" ? LoaderCircle : icon === "play" ? Play : Pause;
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={press}
      className="pointer-events-auto absolute inset-x-0 top-0 bottom-0 grid place-items-center outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:ring-inset max-md:top-2 md:bottom-14"
    >
      <span className="uro-mini-control grid size-9 place-items-center rounded-full bg-overlay text-overlay-foreground md:mt-8 md:size-12">
        <Icon
          className={cn("size-5 md:size-6", icon === "busy" ? "animate-spin" : "fill-current")}
          aria-hidden
        />
      </span>
    </button>
  );
}

/** Goes to its page, where the player goes on. */
function ToPage({
  page,
  label,
  className,
  children,
}: {
  page: Shown["page"];
  label?: string;
  className: string;
  children: ReactNode;
}) {
  const shared = { className, ...(label === undefined ? {} : { "aria-label": label }) };
  if (typeof page === "function") {
    return (
      <button type="button" onClick={page} {...shared}>
        {children}
      </button>
    );
  }
  return page.kind === "item" ? (
    <Link
      to="/library/$entryId"
      params={{ entryId: page.entryId }}
      search={searchOf(page)}
      {...shared}
    >
      {children}
    </Link>
  ) : (
    <Link to="/stream/$viewId" params={{ viewId: page.viewId }} {...shared}>
      {children}
    </Link>
  );
}

/** Its title, over why it waits, or on phones how far it is. */
function Caption({ title, note, position, duration }: Shown) {
  return (
    <>
      <span className="truncate text-sm font-medium">{title}</span>
      {note === null ? null : (
        <span className="truncate text-xs text-muted-foreground">{note}</span>
      )}
      {/* From md up the player's own time shows, over the picture. */}
      {note !== null || duration === null ? null : (
        <span className="truncate text-xs text-muted-foreground tabular-nums md:hidden">
          {formatDuration(position)} / {formatDuration(duration)}
        </span>
      )}
    </>
  );
}

/** A button in a corner of the picture; on phones beside the title. */
const CORNER =
  "uro-mini-control grid size-11 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 md:absolute md:top-3 md:size-9 md:bg-overlay md:text-overlay-foreground";

/** From `md` up, 1.5rem in from the corner of the page's room: under the top bar, beside the navigation. */
const PLACE: Record<MiniCorner, string> = {
  "top-left": "md:top-20 md:left-[calc(var(--side-nav)+1.5rem)]",
  "top-right": "md:top-20 md:right-6",
  "bottom-left": "md:bottom-6 md:left-[calc(var(--side-nav)+1.5rem)]",
  "bottom-right": "md:right-6 md:bottom-6",
};

/**
 * The mini player (docs/library.md "Mini player"): what plays off its page, or, while nothing
 * plays here, what another of the person's devices plays, to go on with. From `md` up a card in the
 * corner it was last dragged to; on phones a bar above the tabs. The player shows its picture and its own timeline,
 * with the scrub previews and chapters (player.css); play, its page, closing and its size are this one's. The
 * player's place (`frame`) stays in the page while nothing shows, so a player leaving its page
 * always has somewhere to go.
 */
export function MiniPlayer({
  source,
  idle,
  on,
  frame,
}: {
  /** What plays in it; null while nothing does. */
  source: PlaybackSource | null;
  /** Nothing plays in this tab, on a page either. */
  idle: boolean;
  /** Settings › Preferences: whether there is one at all. */
  on: boolean;
  frame: (el: HTMLElement | null) => void;
}) {
  const playback = useContext(PlaybackContext);
  const watching = useRouterState({ select: (s) => isWatchPage(s.location.pathname) });
  const playing = usePlaying(playback, source);
  const offer = useOffered(on && idle, watching);
  const size = useMiniWidth();
  // A watch page is about to play its own.
  const shown = playing ?? (watching ? null : offer);
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const drag = useMiniDrag();
  const swipe = useSwipeAway(!desktop, () => {
    shown?.close();
  });
  return (
    <section
      {...(desktop ? drag.handlers : swipe)}
      aria-label="Mini player"
      hidden={shown === null}
      data-corner={drag.corner}
      data-mini-player={shown === null ? undefined : ""}
      data-controls={shown === null || shown.toggle.icon === "pause" ? undefined : ""}
      style={{ "--mini-width": `${String(size.width)}rem` } as CSSProperties}
      className={cn(
        "uro-mini fixed z-20 touch-none bg-popover text-popover-foreground select-none",
        "max-md:inset-x-0 max-md:bottom-[calc(3.625rem+env(safe-area-inset-bottom))] max-md:h-16 max-md:items-center max-md:border-t max-md:border-border max-md:pr-1",
        "md:w-[min(var(--mini-width),calc(100vw-var(--side-nav)-3rem),calc((100dvh-10rem)*16/9))] md:flex-col md:overflow-hidden md:rounded-[0.75rem] md:shadow-menu",
        PLACE[drag.corner],
        KEEP_PLACE_WHEN_LOCKED,
        shown !== null && "flex",
      )}
    >
      {/* On phones the player spans the bar, for its timeline; its picture is this box all the same. */}
      <div className="shrink-0 bg-black max-md:h-full max-md:w-28 md:relative md:aspect-video md:w-full">
        <div ref={frame} className="uro-mini-frame" />
        {shown === null ? null : (
          <div className="pointer-events-none absolute inset-y-0 left-0 max-md:w-28 md:right-0">
            {shown.still === null ? null : (
              <div className="absolute inset-0 bg-raised">
                {shown.still.thumbnailUrl === null ? null : (
                  <img src={shown.still.thumbnailUrl} alt="" className="size-full object-cover" />
                )}
              </div>
            )}
            <Toggle {...shown.toggle} />
          </div>
        )}
        {shown === null ? null : <Progress position={shown.position} duration={shown.duration} />}
      </div>
      {shown === null ? null : (
        <>
          <ToPage
            page={shown.page}
            className="relative grid min-w-0 flex-1 rounded-[0.5rem] px-3 text-left outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:ring-inset md:py-2.5"
          >
            <Caption {...shown} />
          </ToPage>
          <ToPage page={shown.page} label="Expand" className={cn(CORNER, "md:left-3")}>
            <Maximize2 className="size-5 md:size-4.5" aria-hidden />
          </ToPage>
          {/* A finger swipes the phones' bar away instead; a screen reader still finds this there. */}
          <button
            type="button"
            aria-label="Close mini player"
            onClick={shown.close}
            className={cn(CORNER, "max-md:pointer-coarse:sr-only md:right-3")}
          >
            <X className="size-5" aria-hidden />
          </button>
          <MiniResize {...size} at={drag.corner} move={drag.settle} />
        </>
      )}
    </section>
  );
}
