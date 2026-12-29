import { afterEach, describe, expect, it, vi } from "vitest";

import { pauses, plays } from "../test/videoPlayer";
import { moveElement } from "./moveElement";

function setup() {
  const from = document.createElement("div");
  const to = document.createElement("div");
  const el = document.createElement("div");
  const video = document.createElement("video");
  const play = vi.spyOn(video, "play").mockResolvedValue();
  el.append(video);
  from.append(el);
  document.body.append(from, to);
  return { el, to, video, play };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("moveElement", () => {
  it("moves it with moveBefore, which keeps its state, where the browser has it", () => {
    const { el, to } = setup();
    const moveBefore = vi.fn((node: Node) => {
      to.append(node);
    });
    Object.assign(to, { moveBefore });
    moveElement(el, to);
    expect(moveBefore).toHaveBeenCalledWith(el, null);
    expect(el.parentElement).toBe(to);
  });

  it("falls back to putting it there where moveBefore refuses", () => {
    const { el, to } = setup();
    Object.assign(to, {
      moveBefore: () => {
        throw new DOMException("no", "HierarchyRequestError");
      },
    });
    moveElement(el, to);
    expect(el.parentElement).toBe(to);
  });

  it("plays on a video the browser paused as it moved, and leaves a paused one paused", () => {
    vi.useFakeTimers();
    const playing = setup();
    plays(playing.video);
    moveElement(playing.el, playing.to);
    pauses(playing.video);
    const paused = setup();
    moveElement(paused.el, paused.to);
    vi.runAllTimers();
    expect(playing.play).toHaveBeenCalledOnce();
    expect(paused.play).not.toHaveBeenCalled();
  });

  it("leaves one taken away since, which would play on unseen", () => {
    vi.useFakeTimers();
    const { el, to, video, play } = setup();
    plays(video);
    moveElement(el, to);
    el.remove();
    pauses(video);
    vi.runAllTimers();
    expect(play).not.toHaveBeenCalled();
  });
});
