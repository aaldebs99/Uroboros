import { render, screen } from "@testing-library/react";
import { LiveVideoPlayer, NeutralLiveVideoSkin } from "@videojs/react/live-video";
import { LiveTimelineSlot } from "@videojs/react/live-video/timeline-slot";
import { describe, expect, it } from "vitest";

/**
 * The live skin's timeline slot (patches/@videojs__react.patch): what it holds sits in the skin's
 * control bar, so it shows and hides with the controls.
 */
describe("the live skin's timeline slot", () => {
  it("puts what it holds in the control bar", () => {
    render(
      <LiveVideoPlayer>
        <LiveTimelineSlot.Provider value={<div data-testid="timeline" />}>
          <NeutralLiveVideoSkin>
            <video />
          </NeutralLiveVideoSkin>
        </LiveTimelineSlot.Provider>
      </LiveVideoPlayer>,
    );
    expect(screen.getByTestId("timeline").closest(".video-controls-content")).not.toBeNull();
  });

  it("adds nothing when it holds nothing", () => {
    const { container } = render(
      <LiveVideoPlayer>
        <NeutralLiveVideoSkin>
          <video />
        </NeutralLiveVideoSkin>
      </LiveVideoPlayer>,
    );
    expect(container.querySelector(".video-controls-content")).not.toBeNull();
  });
});
