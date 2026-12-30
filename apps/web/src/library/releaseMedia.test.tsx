import { act, render } from "@testing-library/react";
import { StrictMode, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import { Player } from "./Player";
import { useReleasedMedia } from "./releaseMedia";

function Media({ src, mediaKey }: { src: string; mediaKey?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  useReleasedMedia(video, mediaKey);
  return <video key={mediaKey} ref={video} src={src} />;
}

const shown = (within: ParentNode = document) => within.querySelector("video") as HTMLVideoElement;
const later = () => act(() => vi.advanceTimersByTimeAsync(0));

let load: MockInstance<HTMLMediaElement["load"]>;
beforeEach(() => {
  vi.useFakeTimers();
  load = vi.spyOn(HTMLMediaElement.prototype, "load").mockReturnValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("useReleasedMedia", () => {
  it("drops an element's download once it is gone from the page", async () => {
    const { unmount } = render(<Media src="/v.mp4" />);
    const v = shown();
    unmount();
    await later();
    expect(v).not.toHaveAttribute("src");
    expect(load.mock.contexts).toContain(v);
  });

  it("keeps one that stays, as StrictMode runs its effects twice", async () => {
    render(
      <StrictMode>
        <Media src="/v.mp4" />
      </StrictMode>,
    );
    await later();
    expect(shown()).toHaveAttribute("src", "/v.mp4");
    expect(load.mock.contexts).not.toContain(shown());
  });

  it("drops the element another one replaced, and keeps the new one", async () => {
    const { rerender } = render(<Media src="/a.m3u8" mediaKey="a" />);
    const old = shown();
    rerender(<Media src="/b.m3u8" mediaKey="b" />);
    await later();
    expect(old).not.toHaveAttribute("src");
    expect(shown()).toHaveAttribute("src", "/b.m3u8");
    expect(load.mock.contexts).toContain(old);
  });

  it("leaves hls.js's own source to hls.js", async () => {
    const { unmount } = render(<Media src="blob:http://localhost/1" />);
    const v = shown();
    unmount();
    await later();
    expect(v).toHaveAttribute("src", "blob:http://localhost/1");
    expect(load.mock.contexts).not.toContain(v);
  });

  it("is what the player does with its video once it closes", async () => {
    const noop = () => undefined;
    const { unmount } = render(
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
    const v = shown();
    expect(v).toHaveAttribute("src", "/v");
    unmount();
    await later();
    expect(v).not.toHaveAttribute("src");
    expect(load.mock.contexts).toContain(v);
  });
});
