import { type PointerEvent, useRef } from "react";

/** How far a finger moves before it is a swipe, not a tap, in CSS pixels. */
const SLOP = 8;
/** Let go past this share of the bar's height, or this fast (pixels a millisecond), it goes. */
const FAR_ENOUGH = 0.5;
const FAST_ENOUGH = 0.3;
/** A speed is over the finger's last moments, not the whole swipe. */
const RECENT_MS = 80;
const SLIDE_MS = 150;

interface Swipe {
  pointer: number;
  x: number;
  y: number;
  /** It went downward first: the bar follows. */
  down: boolean;
  /** Where it was a moment ago, for its speed. */
  recent: { y: number; t: number }[];
}

function place(el: HTMLElement, y: number, eased: boolean): void {
  el.style.transition = eased
    ? `translate ${String(SLIDE_MS)}ms, opacity ${String(SLIDE_MS)}ms`
    : "";
  el.style.translate = y > 0 ? `0 ${String(y)}px` : "";
  el.style.opacity = y > 0 ? String(Math.max(0, 1 - y / (el.offsetHeight || 1))) : "";
}

/**
 * The phones' mini player bar swiped down to close it: it follows the finger, and goes once let go
 * far enough down or flicked, else slides back. A swipe that starts on the timeline is the
 * timeline's, and one that goes sideways first the navigation drawer's (components/useDrawerDrag.ts).
 */
export function useSwipeAway(enabled: boolean, away: () => void) {
  const swipe = useRef<Swipe | null>(null);
  const end = (e: PointerEvent<HTMLElement>, letGo: boolean) => {
    const s = swipe.current;
    if (s?.pointer !== e.pointerId) return;
    swipe.current = null;
    if (!s.down) return;
    const el = e.currentTarget;
    const by = e.clientY - s.y;
    const from = s.recent.find((r) => e.timeStamp - r.t <= RECENT_MS);
    const speed = from === undefined ? 0 : (e.clientY - from.y) / Math.max(1, e.timeStamp - from.t);
    if (!letGo || (by < el.offsetHeight * FAR_ENOUGH && speed < FAST_ENOUGH)) {
      place(el, 0, true);
      return;
    }
    place(el, el.offsetHeight || 1, true);
    setTimeout(() => {
      away();
      // The bar stays in the page, hidden, for the next player.
      place(el, 0, false);
    }, SLIDE_MS);
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      const onTimeline =
        e.target instanceof Element && e.target.closest('[role="slider"], .media-slider');
      // One not followed yet may never end here (its button went as the bar did): this replaces it.
      const following = swipe.current?.down === true;
      if (!enabled || e.pointerType !== "touch" || following || onTimeline) return;
      const { pointerId: pointer, clientX: x, clientY: y } = e;
      swipe.current = { pointer, x, y, down: false, recent: [{ y, t: e.timeStamp }] };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const s = swipe.current;
      if (s?.pointer !== e.pointerId) return;
      const [dx, dy] = [Math.abs(e.clientX - s.x), e.clientY - s.y];
      if (!s.down) {
        if (Math.max(dx, Math.abs(dy)) < SLOP) return;
        if (dy <= dx) {
          swipe.current = null;
          return;
        }
        s.down = true;
        // Its button isn't pressed by a swipe that ends on it.
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      s.recent = [
        ...s.recent.filter((r) => e.timeStamp - r.t <= RECENT_MS),
        { y: e.clientY, t: e.timeStamp },
      ];
      place(e.currentTarget, dy, false);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      end(e, true);
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => {
      end(e, false);
    },
  };
}
