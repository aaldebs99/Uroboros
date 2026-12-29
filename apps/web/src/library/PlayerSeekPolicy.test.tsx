import { fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MiniContext } from "@/playback/context";

import { Player } from "./Player";
import type { SeekPolicy } from "./PlayerHotkeys";

/**
 * The keys that seek (the arrows, j/l, 0-9, Home/End, the frame steps) go through the player's
 * seek policy: a stream's says the span they move within (a live stream's replay window, a video
 * on demand's whole video) and lands a seek its own way. Here a span of 0 to 1000 s, playback at 100.
 */

const noop = () => undefined;

afterEach(() => {
  vi.restoreAllMocks();
});

async function withPolicy({ mini = false } = {}) {
  const seeks: number[] = [];
  const policy: SeekPolicy = {
    span: () => ({ min: 0, max: 1000, at: 100 }),
    seek: (at) => {
      seeks.push(at);
    },
  };
  const { container } = render(
    <MiniContext.Provider value={mini}>
      <Player
        src="/v"
        title="t"
        start={0}
        autoPlay={false}
        seek={null}
        chapters={[]}
        subtitles={[]}
        onTime={noop}
        onPause={noop}
        onEnded={noop}
        seekPolicy={policy}
      />
    </MiniContext.Provider>,
  );
  const skin = container.querySelector<HTMLElement>("[data-theme='neutral']");
  if (skin === null) throw new Error("no skin container");
  // The hotkeys register once the container has attached.
  await new Promise((r) => setTimeout(r, 0));
  const press = (key: string, on: Element = skin) => {
    fireEvent.keyDown(on, { key });
  };
  return { seeks, press };
}

describe("a seek policy", () => {
  it("takes the arrows and j/l from where it says playback is", async () => {
    const { seeks, press } = await withPolicy();
    press("ArrowRight");
    press("ArrowLeft");
    press("l");
    press("j", document.body);
    expect(seeks).toEqual([105, 95, 110, 90]);
  });

  it("takes 0-9, Home and End as shares of its span", async () => {
    const { seeks, press } = await withPolicy();
    press("5");
    press("0");
    press("Home");
    press("End", document.body);
    expect(seeks).toEqual([500, 0, 0, 1000]);
  });

  it("leaves the page its keys in the mini player", async () => {
    const { seeks, press } = await withPolicy({ mini: true });
    press("j", document.body);
    press("End", document.body);
    expect(seeks).toEqual([]);
  });

  it("takes the frame steps, pausing first", async () => {
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    const { seeks, press } = await withPolicy();
    press(".");
    expect(pause).toHaveBeenCalled();
    expect(seeks[0]).toBeCloseTo(100 + 1 / 30, 5);
  });
});
