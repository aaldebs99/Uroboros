import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MINI_CORNER_KEY, readMiniCorner } from "@/lib/playerPrefs";

import { ITEM_ID } from "../test/libraryItem";
import { mediaPlays, miniPlayer, openAt, video } from "../test/playbackApp";
import { plays } from "../test/videoPlayer";

/** Dragging the mini player to a corner (docs/library.md "Mini player"). jsdom's window is 1024 by 768. */

vi.mock("@/library/playable", () => ({
  canPlayOriginal: () => true,
  hasNativeHls: () => false,
  capabilities: () => ({ copyVideo: true, copyAudio: true }),
}));
vi.mock("@/library/Player", () => import("../test/videoPlayer"));

const CARD = { width: 352, height: 250 };
/** Where the card's corner puts it: jsdom lays nothing out. */
const PLACES: Record<string, { left: number; top: number }> = {
  "bottom-right": { left: 648, top: 494 },
  "bottom-left": { left: 264, top: 494 },
  "top-right": { left: 648, top: 80 },
  "top-left": { left: 264, top: 80 },
};

function wide(matches: boolean) {
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: matches && media.includes("min-width: 48rem"),
    media,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => {
  mediaPlays();
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1024);
  vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(768);
  HTMLElement.prototype.setPointerCapture = () => undefined;
  // A slow hand: 100 ms between its events, so a drop is never a flick.
  let now = 0;
  vi.spyOn(Event.prototype, "timeStamp", "get").mockImplementation(() => (now += 100));
});
afterEach(() => {
  localStorage.clear();
});

/** The app off the page of a playing video, its mini player laid out as a browser would. */
async function playing({ desktop = true } = {}) {
  wide(desktop);
  const { go, router } = await openAt(`/library/${ITEM_ID}`);
  const el = await video();
  act(() => {
    plays(el);
  });
  await go("/downloads");
  const card = await miniPlayer();
  vi.spyOn(card, "getBoundingClientRect").mockImplementation(() => {
    const at = PLACES[card.dataset.corner ?? ""] ?? { left: 0, top: 0 };
    const [x = 0, y = 0] = card.style.translate.split(" ").map((v) => parseFloat(v) || 0);
    return new DOMRect(at.left + x, at.top + y, CARD.width, CARD.height);
  });
  const drag = (on: Element, dx: number, dy: number, { up = true, pointerType = "mouse" } = {}) => {
    const at = (n: number) => ({
      pointerId: 1,
      pointerType,
      button: 0,
      buttons: 1,
      clientX: 800 + dx * n,
      clientY: 600 + dy * n,
    });
    fireEvent.pointerDown(on, at(0));
    fireEvent.pointerMove(on, at(0.5));
    fireEvent.pointerMove(on, at(1));
    const followed = card.style.translate;
    if (up) {
      fireEvent.pointerUp(on, at(1));
      fireEvent.click(on, { detail: 1 });
    }
    return followed;
  };
  return { card, el, drag, router, picture: within(card).getByRole("button", { name: "Pause" }) };
}

describe("dragging the mini player", () => {
  it("follows the pointer and goes to the corner it is let go near, playing on", async () => {
    const { card, drag, picture, el } = await playing();
    expect(card).toHaveAttribute("data-corner", "bottom-right");
    expect(drag(picture, -400, -20)).toBe("-400px -20px");
    expect(card).toHaveAttribute("data-corner", "bottom-left");
    expect(readMiniCorner()).toBe("bottom-left");
    // The click a drag ends with isn't a press on the picture.
    expect(el.paused).toBe(false);
    expect(card.style.translate).toBe("");
  });

  it("goes by its title too, without opening its page", async () => {
    const { card, drag, router } = await playing();
    drag(within(card).getByText("Big Buck Bunny"), 0, -400);
    expect(card).toHaveAttribute("data-corner", "top-right");
    expect(router.state.location.pathname).toBe("/downloads");
  });

  it("stays off the top bar and in the window while dragged", async () => {
    const { drag, picture } = await playing();
    // To the top bar's bottom edge (56), and the window's right one (1024).
    expect(drag(picture, 900, -900, { up: false })).toBe("24px -438px");
  });

  it("goes with a finger as well", async () => {
    const { card, drag, picture } = await playing();
    drag(picture, -400, -400, { pointerType: "touch" });
    expect(card).toHaveAttribute("data-corner", "top-left");
  });

  it("leaves a press that hardly moves a press", async () => {
    const { card, drag, picture, el } = await playing();
    expect(drag(picture, 3, 4)).toBe("");
    expect(card).toHaveAttribute("data-corner", "bottom-right");
    await waitFor(() => {
      expect(el.paused).toBe(true);
    });
  });

  it("goes back where it was when the drag is cut short", async () => {
    const { card, drag, picture } = await playing();
    drag(picture, -400, -400, { up: false });
    fireEvent.pointerCancel(picture, { pointerId: 1, clientX: 400, clientY: 200 });
    expect(card).toHaveAttribute("data-corner", "bottom-right");
    expect(card.style.translate).toBe("");
  });

  it("goes where it was let go when its video ended meanwhile, though it shows nowhere then", async () => {
    const { card, drag, picture } = await playing();
    drag(picture, 0, -400, { up: false });
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue(new DOMRect());
    fireEvent.pointerUp(picture, { pointerId: 1, clientX: 800, clientY: 200 });
    expect(readMiniCorner()).toBe("top-right");
  });

  it("forgets a press let go off the card, before it was a drag", async () => {
    const { card, picture } = await playing();
    const mouse = { pointerId: 1, pointerType: "mouse", button: 0 };
    fireEvent.pointerDown(picture, { ...mouse, buttons: 1, clientX: 990, clientY: 500 });
    // Released outside, which the card never hears of; then the mouse passes over it.
    fireEvent.pointerMove(picture, { ...mouse, buttons: 0, clientX: 800, clientY: 600 });
    expect(card.style.translate).toBe("");
    fireEvent.pointerMove(picture, { ...mouse, buttons: 0, clientX: 700, clientY: 550 });
    expect(card.style.translate).toBe("");
    expect(card).not.toHaveAttribute("data-moving");
  });

  it("is where it was left, or at the bottom right over a junk place", async () => {
    localStorage.setItem(MINI_CORNER_KEY, "top-left");
    expect((await playing()).card).toHaveAttribute("data-corner", "top-left");
    localStorage.setItem(MINI_CORNER_KEY, "middle");
    expect(readMiniCorner()).toBe("bottom-right");
  });

  it("moves with Shift and an arrow key from its resize corner", async () => {
    const { card } = await playing();
    const corner = screen.getByRole("slider", { name: "Resize mini player" });
    fireEvent.keyDown(corner, { key: "ArrowUp", shiftKey: true });
    expect(card).toHaveAttribute("data-corner", "top-right");
    expect(readMiniCorner()).toBe("top-right");
  });

  it("does nothing to the phones' bar", async () => {
    const { card, drag, picture } = await playing({ desktop: false });
    expect(drag(picture, -400, -400)).toBe("");
    expect(card).toHaveAttribute("data-corner", "bottom-right");
  });
});
