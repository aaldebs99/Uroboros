import { describe, expect, it } from "vitest";

import { cornerFor, type MiniCorner, outward, toward, widerBy, within } from "./miniCorner";

/** Where the mini player goes (docs/library.md "Mini player"), in a 1200 by 800 page beside a navigation. */

const AREA = { left: 200, top: 50, right: 1200, bottom: 800 };
const STILL = { x: 0, y: 0 };
const card = (left: number, top: number) => ({ left, top, width: 300, height: 200 });

describe("cornerFor", () => {
  it.each<[MiniCorner, number, number]>([
    ["top-left", 250, 80],
    ["top-right", 700, 80],
    ["bottom-left", 250, 500],
    ["bottom-right", 700, 500],
  ])("is the %s for a card let go nearest it", (corner, left, top) => {
    expect(cornerFor(card(left, top), STILL, AREA)).toBe(corner);
  });

  it("measures from the middle of the room there is, not of the window", () => {
    // Its middle, 650, is right of the window's (600) and left of the room's (700).
    expect(cornerFor(card(500, 80), STILL, AREA)).toBe("top-left");
  });

  it("is where a flick would carry the card", () => {
    expect(cornerFor(card(850, 550), { x: -2, y: 0 }, AREA)).toBe("bottom-left");
    expect(cornerFor(card(850, 550), { x: -2, y: -2 }, AREA)).toBe("top-left");
    expect(cornerFor(card(850, 550), { x: -0.1, y: 0 }, AREA)).toBe("bottom-right");
  });
});

describe("within", () => {
  it("keeps a card off the bars and in the window", () => {
    expect(within(card(700, 500), -900, -900, AREA)).toEqual({ x: -500, y: -450 });
    expect(within(card(700, 500), 900, 900, AREA)).toEqual({ x: 200, y: 100 });
    expect(within(card(700, 500), -30, 40, AREA)).toEqual({ x: -30, y: 40 });
  });
});

describe("resizing", () => {
  it.each<[MiniCorner, number, number]>([
    ["bottom-right", -160, -90],
    ["bottom-left", 160, -90],
    ["top-right", -160, 90],
    ["top-left", 160, 90],
  ])("grows a %s card as its free corner is dragged out", (corner, dx, dy) => {
    expect(widerBy(dx, dy, corner)).toBeCloseTo(160);
    expect(widerBy(-dx, -dy, corner)).toBeCloseTo(-160);
    expect(outward(corner)).toEqual({ x: Math.sign(dx), y: Math.sign(dy) });
  });
});

it("goes to the side an arrow key points at, along the edge it is on", () => {
  expect(toward("bottom-right", "ArrowLeft")).toBe("bottom-left");
  expect(toward("bottom-left", "ArrowUp")).toBe("top-left");
  expect(toward("top-left", "ArrowRight")).toBe("top-right");
  expect(toward("top-right", "ArrowDown")).toBe("bottom-right");
  expect(toward("top-right", "ArrowUp")).toBe("top-right");
  expect(toward("top-right", "Enter")).toBeNull();
});
