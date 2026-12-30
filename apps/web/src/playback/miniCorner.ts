/** Where the mini player's card sits from `md` up (docs/library.md "Mini player"): one corner of the page. */
export const MINI_CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;
export type MiniCorner = (typeof MINI_CORNERS)[number];

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The room the card may be in, in the window's pixels: under the top bar, beside the navigation. */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A card let go in motion counts as this much further on. */
const THROW_MS = 300;

const at = (top: boolean, left: boolean): MiniCorner =>
  `${top ? "top" : "bottom"}-${left ? "left" : "right"}`;

/** The corner a card let go at `card` goes to: nearest its middle, plus where its `speed` (px/ms) carries it. */
export function cornerFor(card: Box, speed: { x: number; y: number }, area: Area): MiniCorner {
  const x = card.left + card.width / 2 + speed.x * THROW_MS;
  const y = card.top + card.height / 2 + speed.y * THROW_MS;
  return at(y < (area.top + area.bottom) / 2, x < (area.left + area.right) / 2);
}

/** A move of `card`, held back at the edges of its room. */
export function within(card: Box, dx: number, dy: number, area: Area): { x: number; y: number } {
  const hold = (by: number, least: number, most: number) => Math.max(least, Math.min(most, by));
  return {
    x: hold(dx, area.left - card.left, area.right - card.left - card.width),
    y: hold(dy, area.top - card.top, area.bottom - card.top - card.height),
  };
}

/** Which way the card's free corner, the one facing the middle of the page, is dragged to grow it. */
export function outward(corner: MiniCorner): { x: 1 | -1; y: 1 | -1 } {
  return { x: corner.endsWith("left") ? 1 : -1, y: corner.startsWith("top") ? 1 : -1 };
}

/**
 * How much wider the card is for a drag of its free corner: the drag's part along the 16:9
 * picture's diagonal, so the corner stays with a pointer that follows it.
 */
export function widerBy(dx: number, dy: number, corner: MiniCorner): number {
  const out = outward(corner);
  return (16 * (16 * dx * out.x + 9 * dy * out.y)) / (16 * 16 + 9 * 9);
}

/** The corner an arrow key moves the card to; null for another key. */
export function toward(corner: MiniCorner, key: string): MiniCorner | null {
  const [top, left] = [corner.startsWith("top"), corner.endsWith("left")];
  switch (key) {
    case "ArrowLeft":
      return at(top, true);
    case "ArrowRight":
      return at(top, false);
    case "ArrowUp":
      return at(true, left);
    case "ArrowDown":
      return at(false, left);
    default:
      return null;
  }
}
