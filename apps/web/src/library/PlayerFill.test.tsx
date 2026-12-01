import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Player } from "./Player";

/**
 * Fullscreen on an iPhone (no element fullscreen): in the home-screen app the player fills the
 * screen with its own controls; in a Safari tab the video goes to iOS's own player, as before.
 * Elsewhere neither: element fullscreen, as before.
 */

const noop = () => undefined;
type Proto = { webkitSetPresentationMode?: unknown };
const proto = HTMLVideoElement.prototype as unknown as Proto;

afterEach(() => {
  delete proto.webkitSetPresentationMode;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function iPhone(standalone: boolean) {
  const present = vi.fn();
  proto.webkitSetPresentationMode = present;
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: standalone && q === "(display-mode: standalone)",
    media: q,
    addEventListener: noop,
    removeEventListener: noop,
  }));
  return present;
}

const player = () =>
  render(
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
    />,
  );

describe("fullscreen on an iPhone", () => {
  it("fills the screen in the home-screen app, and the same button leaves", async () => {
    const present = iPhone(true);
    const { container } = player();
    const skin = container.querySelector(".uro-player");
    expect(skin).toHaveAttribute("data-uro-fill-fallback");
    fireEvent.click(await screen.findByRole("button", { name: /enter fullscreen/i }));
    await waitFor(() => {
      expect(skin).toHaveAttribute("data-uro-fill");
    });
    expect(present).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: /exit fullscreen/i }));
    await waitFor(() => {
      expect(skin).not.toHaveAttribute("data-uro-fill");
    });
  });

  it("hands the video to iOS's own player in a Safari tab", async () => {
    const present = iPhone(false);
    const { container } = player();
    expect(container.querySelector(".uro-player")).not.toHaveAttribute("data-uro-fill-fallback");
    fireEvent.click(await screen.findByRole("button", { name: /enter fullscreen/i }));
    await waitFor(() => {
      expect(present).toHaveBeenCalledWith("fullscreen");
    });
  });
});

describe("fullscreen elsewhere", () => {
  it("never fills", () => {
    const { container } = player();
    expect(container.querySelector(".uro-player")).not.toHaveAttribute("data-uro-fill-fallback");
  });
});
