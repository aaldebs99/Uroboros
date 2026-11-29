import { fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Player, type PlayerProps } from "./Player";

/**
 * A saved clip playing on its own (docs/sharing.md#clips): the skin's timeline and time show the
 * clip, from 0:00 to its length, while the video plays on its own timeline.
 */

const noop = () => undefined;

/** A media element with a 10-minute file's metadata in. */
const STUBBED = ["readyState", "duration"] as const;
const saved = new Map<string, PropertyDescriptor | undefined>();

beforeEach(() => {
  for (const name of STUBBED) {
    saved.set(name, Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, name));
  }
  Object.defineProperty(HTMLMediaElement.prototype, "readyState", {
    configurable: true,
    get: () => 4,
  });
  Object.defineProperty(HTMLMediaElement.prototype, "duration", {
    configurable: true,
    get: () => 600,
  });
});

afterEach(() => {
  for (const name of STUBBED) {
    const desc = saved.get(name);
    if (desc) Object.defineProperty(HTMLMediaElement.prototype, name, desc);
    else Reflect.deleteProperty(HTMLMediaElement.prototype, name);
  }
});

const props = (over: Partial<PlayerProps> = {}): PlayerProps => ({
  src: "/v",
  title: "The beach",
  start: 62,
  autoPlay: false,
  seek: null,
  chapters: [],
  subtitles: [],
  onTime: noop,
  onPause: noop,
  onEnded: noop,
  ...over,
});

/** The player, once the media says it has its metadata. */
function readout(p: PlayerProps): HTMLElement {
  const { container } = render(<Player {...p} />);
  const video = container.querySelector("video") as HTMLVideoElement;
  fireEvent(video, new Event("loadedmetadata"));
  fireEvent(video, new Event("durationchange"));
  return container;
}

describe("a saved clip's window", () => {
  it("has the skin count the clip, 0:00 to its length, not the whole video", async () => {
    const container = readout(props({ clipWindow: { start: 62, end: 90 } }));
    await waitFor(() => {
      expect(container).toHaveTextContent("0:28");
    });
    expect(container).not.toHaveTextContent("10:00");
  });

  it("leaves the whole video's timeline to a video played whole", async () => {
    const container = readout(props());
    await waitFor(() => {
      expect(container).toHaveTextContent("10:00");
    });
  });
});
