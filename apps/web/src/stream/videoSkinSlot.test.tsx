import { render, screen } from "@testing-library/react";
import { NeutralVideoSkin, VideoPlayer } from "@videojs/react/video";
import { VideoTimelineSlot } from "@videojs/react/video/timeline-slot";
import { describe, expect, it } from "vitest";

/**
 * The video skin's timeline slot (patches/@videojs__react.patch): a video on demand's own timeline
 * and time stand in the control bar where the skin's time slider and time were.
 */
describe("the video skin's timeline slot", () => {
  it("puts what it holds where the skin's time slider and time were", () => {
    const { container } = render(
      <VideoPlayer>
        <VideoTimelineSlot.Provider
          value={{ slider: <div data-testid="slider" />, time: <span data-testid="time" /> }}
        >
          <NeutralVideoSkin>
            <video />
          </NeutralVideoSkin>
        </VideoTimelineSlot.Provider>
      </VideoPlayer>,
    );
    expect(screen.getByTestId("slider").closest(".video-time-slider-group")).not.toBeNull();
    expect(screen.getByTestId("time").closest(".video-controls-start")).not.toBeNull();
    expect(container.querySelector(".media-time-slider")).toBeNull();
    expect(container.querySelector(".media-time-toggle")).toBeNull();
  });

  it("keeps the skin's own when it holds nothing", () => {
    const { container } = render(
      <VideoPlayer>
        <NeutralVideoSkin>
          <video />
        </NeutralVideoSkin>
      </VideoPlayer>,
    );
    expect(container.querySelector(".media-time-slider")).not.toBeNull();
    expect(container.querySelector(".media-time-toggle")).not.toBeNull();
  });
});
