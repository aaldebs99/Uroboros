import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";

import { MINI_WIDTH, readMiniWidth, storeMiniWidth } from "@/lib/playerPrefs";

const clamp = (rem: number) => Math.min(MINI_WIDTH.max, Math.max(MINI_WIDTH.min, rem));

/**
 * How much wider the card is for a drag of its top left corner: the drag's part along the 16:9
 * picture's diagonal, so the corner stays with a pointer that follows it.
 */
export function widerBy(dx: number, dy: number): number {
  return (-16 * (16 * dx + 9 * dy)) / (16 * 16 + 9 * 9);
}

const remPixels = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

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

/** The card's top left corner, which resizes it: by a drag, or the arrow keys once focused. */
export function MiniResize({ width, resize, settle }: ReturnType<typeof useMiniWidth>) {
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
    const step = { ArrowLeft: 1, ArrowUp: 1, ArrowRight: -1, ArrowDown: -1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    settle(shown(e.currentTarget) + step);
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Resize mini player"
      aria-valuemin={MINI_WIDTH.min}
      aria-valuemax={MINI_WIDTH.max}
      aria-valuenow={Math.round(width)}
      data-dragging={dragging ? "" : undefined}
      className="absolute top-0 left-0 size-5 cursor-nwse-resize touch-none rounded-tl-[0.75rem] outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:ring-inset max-md:hidden"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, from: shown(e.currentTarget) };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d !== null) resize(d.from + widerBy(e.clientX - d.x, e.clientY - d.y) / remPixels());
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
    >
      <span
        className="uro-mini-control absolute top-1 left-1 size-3 rounded-tl-[0.5rem] border-t-2 border-l-2 border-overlay-foreground"
        aria-hidden
      />
    </div>
  );
}
