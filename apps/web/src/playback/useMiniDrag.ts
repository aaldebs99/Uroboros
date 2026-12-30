import { type DragEvent, type MouseEvent, type PointerEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { readMiniCorner, storeMiniCorner } from "@/lib/playerPrefs";

import { type Area, type Box, cornerFor, type MiniCorner, within } from "./miniCorner";
import { remPixels } from "./MiniResize";

/** How far a pointer moves before it is a drag, not a press, in CSS pixels. */
const SLOP = 8;
/** A speed is over the pointer's last moments, not the whole drag. */
const RECENT_MS = 80;
const GLIDE_MS = 200;
const TOP_BAR_REM = 3.5;
/** What takes its own drags: the resize corner and the player's timeline row. */
const OWN_DRAGS = '[role="slider"], .media-slider, .video-controls-content';

interface Drag {
  pointer: number;
  x: number;
  y: number;
  /** Once it is a drag: where the card belongs, and how far off it was picked up (still gliding). */
  from: { home: Box; dx: number; dy: number } | null;
  /** Where the pointer was a moment ago, for its speed. */
  recent: { x: number; y: number; t: number }[];
}

/** The page under the top bar and beside the side navigation (`--side-nav`, index.css). */
function room(el: HTMLElement): Area {
  const page = document.documentElement;
  const rem = remPixels();
  const nav = parseFloat(getComputedStyle(el).getPropertyValue("--side-nav")) || 0;
  return {
    left: nav * rem,
    top: TOP_BAR_REM * rem,
    right: page.clientWidth,
    bottom: page.clientHeight,
  };
}

function place(el: HTMLElement, x: number, y: number): void {
  el.style.translate = x === 0 && y === 0 ? "" : `${String(x)}px ${String(y)}px`;
}

const calm = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Where the card is for a pointer at `e`: held within `area`, from where it was picked up. */
function carried(d: Drag, from: NonNullable<Drag["from"]>, e: PointerEvent, area: Area) {
  return within(from.home, from.dx + e.clientX - d.x, from.dy + e.clientY - d.y, area);
}

/** Lets go of `el`: `change` puts it where it belongs, and it glides there from where it showed. */
function glide(el: HTMLElement, change: () => void): void {
  const before = el.getBoundingClientRect();
  change();
  el.style.transition = "none";
  place(el, 0, 0);
  if (calm()) return;
  const after = el.getBoundingClientRect();
  place(el, before.left - after.left, before.top - after.top);
  // Laid out there first, so the browser has somewhere to glide from.
  el.getBoundingClientRect();
  el.style.transition = `translate ${String(GLIDE_MS)}ms ease-out`;
  place(el, 0, 0);
}

/**
 * The mini player's corner from `md` up, remembered in this browser, and dragging the card to
 * another: it follows the pointer, held off the bars, and let go it glides to the corner it was
 * going to (`cornerFor`). A press that hardly moves stays a press.
 */
export function useMiniDrag() {
  const [corner, setCorner] = useState(readMiniCorner);
  const drag = useRef<Drag | null>(null);
  /** The last press became a drag: the click it ends with is not a press of what is under it. */
  const dragged = useRef(false);
  const settle = (el: HTMLElement, next: MiniCorner) => {
    glide(el, () => {
      flushSync(() => {
        setCorner(next);
      });
    });
    storeMiniCorner(next);
  };
  const end = (e: PointerEvent<HTMLElement>, letGo: boolean) => {
    const d = drag.current;
    if (d?.pointer !== e.pointerId) return;
    drag.current = null;
    if (d.from === null) return;
    const el = e.currentTarget;
    delete el.dataset.moving;
    if (!letGo) {
      settle(el, corner);
      return;
    }
    const past = d.recent.find((r) => e.timeStamp - r.t <= RECENT_MS);
    const ms = past === undefined ? 1 : Math.max(1, e.timeStamp - past.t);
    const speed =
      past === undefined
        ? { x: 0, y: 0 }
        : { x: (e.clientX - past.x) / ms, y: (e.clientY - past.y) / ms };
    // Not measured now: a player that closed meanwhile (its video ended) shows nowhere.
    const { home } = d.from;
    const area = room(el);
    const to = carried(d, d.from, e, area);
    const card = { ...home, left: home.left + to.x, top: home.top + to.y };
    settle(el, cornerFor(card, speed, area));
  };
  const handlers = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      dragged.current = false;
      const own = e.target instanceof Element && e.target.closest(OWN_DRAGS) !== null;
      if (e.button !== 0 || own || drag.current?.from != null) return;
      const { pointerId: pointer, clientX: x, clientY: y } = e;
      drag.current = { pointer, x, y, from: null, recent: [{ x, y, t: e.timeStamp }] };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (d?.pointer !== e.pointerId) return;
      const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
      const el = e.currentTarget;
      if (d.from === null) {
        // Let go off the card, before it had the pointer's capture: that press is over.
        if (e.buttons === 0) {
          drag.current = null;
          return;
        }
        if (Math.hypot(dx, dy) < SLOP) return;
        dragged.current = true;
        const shows = el.getBoundingClientRect();
        el.style.transition = "none";
        place(el, 0, 0);
        const { left, top, width, height } = el.getBoundingClientRect();
        const home = { left, top, width, height };
        d.from = { home, dx: shows.left - home.left, dy: shows.top - home.top };
        el.dataset.moving = "";
        el.setPointerCapture(e.pointerId);
      }
      d.recent = [
        ...d.recent.filter((r) => e.timeStamp - r.t <= RECENT_MS),
        { x: e.clientX, y: e.clientY, t: e.timeStamp },
      ];
      const to = carried(d, d.from, e, room(el));
      place(el, to.x, to.y);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      end(e, true);
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      end(e, false);
    },
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      // A key's click (no `detail`) is its own.
      if (!dragged.current || e.detail === 0) return;
      dragged.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    // The browser's own dragging of the title's link or the picture would take the pointer away.
    onDragStart: (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
    },
  };
  return { corner, settle, handlers };
}
