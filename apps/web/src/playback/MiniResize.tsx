import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";

import { MINI_WIDTH, readMiniWidth, storeMiniWidth } from "@/lib/playerPrefs";
import { cn } from "@/lib/utils";

import { type MiniCorner, outward, toward, widerBy } from "./miniCorner";

const clamp = (rem: number) => Math.min(MINI_WIDTH.max, Math.max(MINI_WIDTH.min, rem));

export const remPixels = () =>
  parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

/** The mini player's width from `md` up, in rem, remembered in this browser. */
export function useMiniWidth() {
  const [width, setWidth] = useState(readMiniWidth);
  return {
    width,
    resize: (rem: number) => {
      setWidth(clamp(rem));
    },
    /** The person let go: what it came to, which a small window may have held back. */
    settle: (rem: number) => {
      setWidth(clamp(rem));
      storeMiniWidth(clamp(rem));
    },
  };
}

/** The card's free corner for each place: the one facing the middle of the page. */
const PLACE: Record<MiniCorner, { corner: string; mark: string }> = {
  "bottom-right": {
    corner: "top-0 left-0 cursor-nw-resize rounded-tl-[0.75rem]",
    mark: "top-1 left-1 rounded-tl-[0.5rem] border-t-2 border-l-2 border-overlay-foreground",
  },
  "bottom-left": {
    corner: "top-0 right-0 cursor-ne-resize rounded-tr-[0.75rem]",
    mark: "top-1 right-1 rounded-tr-[0.5rem] border-t-2 border-r-2 border-overlay-foreground",
  },
  // Under the picture, on the title's own background.
  "top-right": {
    corner: "bottom-0 left-0 cursor-sw-resize rounded-bl-[0.75rem]",
    mark: "bottom-1 left-1 rounded-bl-[0.5rem] border-b-2 border-l-2 border-muted-foreground",
  },
  "top-left": {
    corner: "right-0 bottom-0 cursor-se-resize rounded-br-[0.75rem]",
    mark: "right-1 bottom-1 rounded-br-[0.5rem] border-r-2 border-b-2 border-muted-foreground",
  },
};

/**
 * The card's free corner, which resizes it: by a drag, or the arrow keys once focused, which with
 * Shift move the card to the side they point at (`move`).
 */
export function MiniResize({
  width,
  resize,
  settle,
  at,
  move,
}: ReturnType<typeof useMiniWidth> & {
  /** The corner of the page the card is in. */
  at: MiniCorner;
  move: (card: HTMLElement, to: MiniCorner) => void;
}) {
  const drag = useRef<{ x: number; y: number; from: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  /** The card's width as it shows, in rem: its window may allow less than was asked for. */
  const shown = (el: HTMLElement) => {
    const card = el.closest("section")?.getBoundingClientRect().width ?? 0;
    return card > 0 ? card / remPixels() : width;
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current === null) return;
    drag.current = null;
    setDragging(false);
    settle(shown(e.currentTarget));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const to = toward(at, e.key);
    if (to === null) return;
    e.preventDefault();
    const card = e.currentTarget.closest("section");
    if (e.shiftKey) {
      if (card !== null && to !== at) move(card, to);
      return;
    }
    const out = outward(at);
    const step = { ArrowLeft: -out.x, ArrowRight: out.x, ArrowUp: -out.y }[e.key] ?? out.y;
    settle(shown(e.currentTarget) + step);
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Resize mini player"
      aria-description="With Shift, the arrow keys move it to another corner"
      aria-valuemin={MINI_WIDTH.min}
      aria-valuemax={MINI_WIDTH.max}
      aria-valuenow={Math.round(width)}
      data-dragging={dragging ? "" : undefined}
      className={cn(
        "absolute size-5 touch-none outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:ring-inset max-md:hidden",
        PLACE[at].corner,
      )}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, from: shown(e.currentTarget) };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d !== null)
          resize(d.from + widerBy(e.clientX - d.x, e.clientY - d.y, at) / remPixels());
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
    >
      <span className={cn("uro-mini-control absolute size-3", PLACE[at].mark)} aria-hidden />
    </div>
  );
}
