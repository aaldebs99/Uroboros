import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Player } from "./Player";

/**
 * A video on demand's own timeline (stream/StreamTimeline.tsx): the skin shows it in place of its
 * time slider and time, through the patch's timeline slot.
 */

const noop = () => undefined;

describe("the player's timeline slot", () => {
  it("shows a timeline it is given in place of the skin's time slider and time", () => {
    const { container } = render(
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
        timeline={{ slider: <div data-testid="slider" />, time: <span data-testid="time" /> }}
      />,
    );
    expect(screen.getByTestId("slider").closest(".video-controls-content")).not.toBeNull();
    expect(screen.getByTestId("time").closest(".video-controls-content")).not.toBeNull();
    expect(container.querySelector(".media-time-slider")).toBeNull();
  });
});
