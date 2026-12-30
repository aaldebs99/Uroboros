import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { MINI_WIDTH_KEY, readMiniWidth } from "@/lib/playerPrefs";

import type { MiniCorner } from "./miniCorner";
import { MiniResize, useMiniWidth } from "./MiniResize";

/** The mini player's corner (docs/library.md "Mini player"). jsdom lays nothing out: 1rem is 16. */

function Card({ at }: { at: MiniCorner }) {
  const size = useMiniWidth();
  return (
    <section data-testid="card" data-width={size.width}>
      <MiniResize {...size} at={at} move={() => undefined} />
    </section>
  );
}

function setup(at: MiniCorner = "bottom-right") {
  render(<Card at={at} />);
  const corner = screen.getByRole("slider", { name: "Resize mini player" });
  corner.setPointerCapture = () => undefined;
  const drag = (dx: number, dy: number) => {
    fireEvent.pointerDown(corner, { button: 0, clientX: 500, clientY: 500 });
    fireEvent.pointerMove(corner, { clientX: 500 + dx, clientY: 500 + dy });
    fireEvent.pointerUp(corner);
  };
  return { corner, drag, width: () => Number(screen.getByTestId("card").dataset.width) };
}

afterEach(() => {
  localStorage.clear();
});

describe("MiniResize", () => {
  it("grows as its corner is dragged out, staying under the pointer, and is remembered", () => {
    const { drag, width } = setup();
    expect(width()).toBe(22);
    drag(-160, -90);
    expect(width()).toBeCloseTo(32);
    expect(readMiniWidth()).toBeCloseTo(32);
  });

  it("stops at its smallest and largest", () => {
    const { drag, width } = setup();
    drag(2000, 2000);
    expect(width()).toBe(16);
    drag(-9000, -9000);
    expect(width()).toBe(60);
  });

  it("resizes with the arrow keys", async () => {
    const { corner, width } = setup();
    corner.focus();
    await userEvent.keyboard("{ArrowLeft}{ArrowUp}{ArrowRight}");
    expect(width()).toBe(23);
  });

  it("follows the corner the card is in: its free corner, dragged or keyed outward, grows it", async () => {
    const { corner, drag, width } = setup("top-left");
    expect(corner).toHaveClass("right-0", "bottom-0", "cursor-se-resize");
    drag(160, 90);
    expect(width()).toBeCloseTo(32);
    corner.focus();
    await userEvent.keyboard("{ArrowRight}{ArrowDown}{ArrowLeft}");
    expect(width()).toBeCloseTo(33);
  });

  it("starts at the normal size over a junk one", () => {
    localStorage.setItem(MINI_WIDTH_KEY, "wide");
    expect(setup().width()).toBe(22);
  });
});
