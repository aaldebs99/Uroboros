import { DESKTOP_QUERY, useMediaQuery } from "@/lib/media";
import { useUiScale } from "@/lib/uiScale";

/**
 * A window with room for three toasts that ask under the top bar, and a passing one after them:
 * each takes some 10rem. A media query's rem is the browser's own, so the UI's size goes in here.
 */
export const askRoomQuery = (scale: number) =>
  `${DESKTOP_QUERY} and (min-height: ${String(40 * scale)}rem)`;

/**
 * How many ask at once, each in a toast of its own: three where they fit, and one on a phone or in
 * a short window (a phone on its side, a zoomed laptop), where more would be out of reach.
 */
export function useAskRoom(): number {
  const { scale } = useUiScale();
  return useMediaQuery(askRoomQuery(scale)) ? 3 : 1;
}
