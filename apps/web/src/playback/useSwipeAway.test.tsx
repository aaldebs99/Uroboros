import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSwipeAway } from "./useSwipeAway";

/** The phones' bar swiped away (docs/library.md "Mini player"), 64 pixels high as it is there. */

const away = vi.fn();

function Bar({ enabled = true }: { enabled?: boolean }) {
  return (
    <section data-testid="bar" {...useSwipeAway(enabled, away)}>
      <div role="slider" aria-label="Seek" aria-valuenow={0} tabIndex={0} />
    </section>
  );
}

function setup(enabled = true) {
  render(<Bar enabled={enabled} />);
  const bar = screen.getByTestId("bar");
  Object.defineProperty(bar, "offsetHeight", { value: 64 });
  bar.setPointerCapture = () => undefined;
  /** A finger from 100, 100 by `dx` and `dy` in steps, 50 ms each, then still for `rest`. */
  const swipe = (dx: number, dy: number, { on = bar, rest = 200 } = {}) => {
    const at = (n: number) => ({
      pointerId: 1,
      pointerType: "touch",
      clientX: 100 + (dx * n) / 4,
      clientY: 100 + (dy * n) / 4,
    });
    fireEvent.pointerDown(on, at(0));
    for (const n of [1, 2, 3, 4]) {
      vi.advanceTimersByTime(50);
      fireEvent.pointerMove(on, at(n));
    }
    const followed = bar.style.translate;
    vi.advanceTimersByTime(rest);
    fireEvent.pointerUp(on, at(4));
    vi.runAllTimers();
    return followed;
  };
  return { bar, swipe };
}

beforeEach(() => {
  away.mockClear();
  vi.useFakeTimers();
  // An event's time is the page's own clock, which the fake one doesn't move.
  vi.spyOn(Event.prototype, "timeStamp", "get").mockImplementation(() => Date.now());
});
afterEach(() => {
  vi.useRealTimers();
});

describe("useSwipeAway", () => {
  it("follows a finger down and closes once let go far enough", () => {
    const { bar, swipe } = setup();
    expect(swipe(5, 40)).toBe("0 40px");
    expect(away).toHaveBeenCalledOnce();
    // Back in place for the next player.
    expect(bar.style.translate).toBe("");
    expect(bar.style.opacity).toBe("");
  });

  it("slides back when let go early, unless flicked", () => {
    const { bar, swipe } = setup();
    expect(swipe(0, 20)).toBe("0 20px");
    expect(away).not.toHaveBeenCalled();
    expect(bar.style.translate).toBe("");
    const flick = { pointerId: 2, pointerType: "touch", clientX: 0 };
    fireEvent.pointerDown(bar, { ...flick, clientY: 0 });
    vi.advanceTimersByTime(20);
    fireEvent.pointerMove(bar, { ...flick, clientY: 24 });
    fireEvent.pointerUp(bar, { ...flick, clientY: 24 });
    vi.runAllTimers();
    expect(away).toHaveBeenCalledOnce();
  });

  it("leaves sideways and upward swipes, the timeline's and the card alone", () => {
    const { swipe } = setup();
    expect(swipe(60, 40)).toBe("");
    expect(swipe(0, -60)).toBe("");
    expect(swipe(0, 60, { on: screen.getByRole("slider") })).toBe("");
    expect(away).not.toHaveBeenCalled();
  });

  it("does nothing from md up", () => {
    expect(setup(false).swipe(0, 60)).toBe("");
    expect(away).not.toHaveBeenCalled();
  });

  it("works again after a touch whose end never came", () => {
    const { bar, swipe } = setup();
    fireEvent.pointerDown(bar, { pointerId: 9, pointerType: "touch", clientX: 0, clientY: 0 });
    expect(swipe(0, 40)).toBe("0 40px");
    expect(away).toHaveBeenCalledOnce();
  });
});
