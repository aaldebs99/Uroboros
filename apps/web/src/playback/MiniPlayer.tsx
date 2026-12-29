import { Link, useRouterState } from "@tanstack/react-router";
import { LoaderCircle, Pause, Play, X } from "lucide-react";
import { type ReactNode, useContext, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { KEEP_PLACE_WHEN_LOCKED } from "@/lib/scrollLock";
import { cn } from "@/lib/utils";
import { isWatchPage } from "@/nav";

import { type Playback, PlaybackContext } from "./context";
import { type PlaybackSource, searchOf } from "./source";
import { useOffer } from "./useOffer";

const OVER_PICTURE =
  "absolute inset-0 grid place-items-center outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:ring-inset";

/** How far it is, along the bottom of the picture (the bar's top on phones). */
function Progress({ position, duration }: { position: number; duration: number | null }) {
  if (duration === null) return null;
  const share = Math.min(1, position / duration);
  return (
    <div className="absolute inset-x-0 bottom-0 h-0.75 bg-white/25" aria-hidden>
      <div className="h-full bg-primary" style={{ width: `${String(share * 100)}%` }} />
    </div>
  );
}

/** The title with a line under it, and the two buttons. */
function Row({
  title,
  note,
  children,
}: {
  title: string;
  note: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1 pr-1 pl-3 md:py-1.5">
      <div className="mr-auto grid min-w-0">
        <p className="truncate text-sm font-medium">{title}</p>
        {note === null ? null : <p className="truncate text-xs text-muted-foreground">{note}</p>}
      </div>
      {children}
    </div>
  );
}

function Close({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="ghost" size="icon" aria-label="Close mini player" onClick={onClick}>
      <X className="size-5" aria-hidden />
    </Button>
  );
}

/** Opens what plays on its page, where the player goes on. */
function OpenPage({ source, title }: { source: PlaybackSource; title: string }) {
  const label = `Open ${title}`;
  return source.kind === "item" ? (
    <Link
      to="/library/$entryId"
      params={{ entryId: source.entryId }}
      search={searchOf(source)}
      aria-label={label}
      className={OVER_PICTURE}
    />
  ) : (
    <Link
      to="/stream/$viewId"
      params={{ viewId: source.viewId }}
      aria-label={label}
      className={OVER_PICTURE}
    />
  );
}

/** What the mini player shows: a cover over the picture, and the row beside or under it. */
interface Parts {
  cover: ReactNode;
  row: ReactNode;
}

function usePlayingParts(playback: Playback | null, source: PlaybackSource | null): Parts | null {
  const status = useSyncExternalStore(
    playback?.status.subscribe ?? noSubscribe,
    // Only while it shows: on its page the player's every time update is nothing to this.
    () => (source === null ? null : (playback?.status.get() ?? null)),
  );
  if (playback === null || source === null || status === null) return null;
  const title = status.title ?? "Loading…";
  return {
    cover: (
      <>
        <OpenPage source={source} title={title} />
        <Progress position={status.position} duration={status.duration} />
      </>
    ),
    row: (
      <Row title={title} note={status.note}>
        <Button
          variant="ghost"
          size="icon"
          aria-label={status.paused ? "Play" : "Pause"}
          disabled={status.note !== null}
          onClick={playback.toggle}
        >
          {status.paused ? (
            <Play className="size-5 fill-current" aria-hidden />
          ) : (
            <Pause className="size-5 fill-current" aria-hidden />
          )}
        </Button>
        <Close onClick={playback.close} />
      </Row>
    ),
  };
}

const noSubscribe = () => () => undefined;

function useOfferParts(open: boolean): Parts | null {
  const { offer, busy, resume, dismiss } = useOffer(open);
  if (offer === null) return null;
  const live = offer.source.kind === "stream" && offer.source.live;
  return {
    cover: (
      <>
        <div className="absolute inset-0 bg-raised">
          {offer.thumbnailUrl === null ? null : (
            <img src={offer.thumbnailUrl} alt="" className="size-full object-cover" />
          )}
        </div>
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          className={OVER_PICTURE}
          disabled={busy}
          onClick={resume}
        >
          <span className="grid size-9 place-items-center rounded-full bg-overlay text-overlay-foreground md:size-12">
            {busy ? (
              <LoaderCircle className="size-5 animate-spin" />
            ) : (
              <Play className="size-5 fill-current" />
            )}
          </span>
        </button>
        <Progress position={offer.position} duration={offer.duration} />
      </>
    ),
    row: (
      <Row title={offer.title} note={live ? "Watch live here" : "Resume here"}>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Resume ${offer.title}`}
          disabled={busy}
          onClick={resume}
        >
          <Play className="size-5 fill-current" aria-hidden />
        </Button>
        <Close onClick={dismiss} />
      </Row>
    ),
  };
}

/**
 * The mini player (docs/library.md "Mini player"): what plays off its page, or, while nothing
 * plays here, what another of the person's devices plays, to go on with. From `md` up a card at the
 * bottom right; on phones a bar above the tabs. Its picture (`frame`) stays in the page while
 * nothing shows, so a player leaving its page always has somewhere to go.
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
  const playing = usePlayingParts(playback, source);
  const offer = useOfferParts(on && idle);
  // A watch page is about to play its own.
  const parts = playing ?? (watching ? null : offer);
  return (
    <section
      aria-label="Mini player"
      hidden={parts === null}
      data-mini-player={parts === null ? undefined : ""}
      className={cn(
        "fixed z-20 overflow-hidden bg-popover text-popover-foreground",
        "max-md:inset-x-0 max-md:bottom-[calc(3.625rem+env(safe-area-inset-bottom))] max-md:h-16 max-md:border-t max-md:border-border",
        "md:right-6 md:bottom-6 md:w-88 md:flex-col md:rounded-[0.75rem] md:shadow-menu",
        KEEP_PLACE_WHEN_LOCKED,
        parts !== null && "flex",
      )}
    >
      <div className="relative shrink-0 overflow-hidden bg-black max-md:h-full max-md:w-28 md:aspect-video md:w-full">
        <div ref={frame} className="uro-mini-frame" />
        {parts?.cover}
      </div>
      {parts?.row}
    </section>
  );
}
