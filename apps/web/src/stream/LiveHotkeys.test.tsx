import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  LiveVideoPlayer,
  NeutralLiveVideoSkin,
  Video as LiveVideo,
} from "@videojs/react/live-video";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { streamView } from "../test/streams";
import { LiveHotkeys } from "./LiveHotkeys";
import { LivePlayer } from "./LivePlayer";

/**
 * A live stream's keys (docs/streams.md): `j`/`l` seek 10 s and the arrows 5 s within the replay
 * window, a seek within a second of live going live, and page-wide like a video's keys. jsdom's
 * video says nothing of where live begins, so live is the window's newest second, 150.
 */

/** Replaces a media property on every video for one test. */
function stub(name: "readyState" | "seekable", value: unknown): () => void {
  const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, name);
  Object.defineProperty(HTMLMediaElement.prototype, name, {
    configurable: true,
    get: () => value,
  });
  return () => {
    if (desc) Object.defineProperty(HTMLMediaElement.prototype, name, desc);
  };
}

const restores: (() => void)[] = [];
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
  vi.restoreAllMocks();
});

/** The live player at `at` seconds of a window kept from 0 to 150 s, beside `page`. */
async function liveAt(at: number, page: ReactNode = null) {
  restores.push(
    stub("readyState", 4),
    stub("seekable", { length: 1, start: () => 0, end: () => 150 }),
  );
  const { container } = render(
    <>
      <LiveVideoPlayer>
        <NeutralLiveVideoSkin>
          <LiveVideo />
          <LiveHotkeys />
        </NeutralLiveVideoSkin>
      </LiveVideoPlayer>
      {page}
    </>,
  );
  const video = container.querySelector("video") as HTMLVideoElement;
  const skin = container.querySelector<HTMLElement>("[data-theme='neutral']");
  if (skin === null) throw new Error("no skin container");
  video.currentTime = at;
  fireEvent(video, new Event("progress"));
  fireEvent(video, new Event("timeupdate"));
  // The hotkeys register once the container has attached.
  await new Promise((r) => setTimeout(r, 0));
  /** A key pressed on `on`: the player unless said otherwise. */
  const press = (key: string, on: Element = skin) => {
    fireEvent.keyDown(on, { key });
    fireEvent(video, new Event("seeked"));
    fireEvent(video, new Event("timeupdate"));
  };
  return { video, press };
}

describe("a live stream's keys", () => {
  it("seek 10 s with j and l, 5 s with the arrows", async () => {
    const { video, press } = await liveAt(100);
    press("j");
    expect(video.currentTime).toBe(90);
    press("l");
    expect(video.currentTime).toBe(100);
    press("ArrowLeft");
    expect(video.currentTime).toBe(95);
    press("ArrowRight");
    expect(video.currentTime).toBe(100);
  });

  it("go live from within a second of it, and never past it", async () => {
    const near = await liveAt(144.5);
    near.press("ArrowRight");
    expect(near.video.currentTime).toBe(150);
  });

  it("stop short of live from further behind", async () => {
    const { video, press } = await liveAt(140);
    press("ArrowRight");
    expect(video.currentTime).toBe(145);
    press("l");
    expect(video.currentTime).toBe(150);
  });

  it("stop at the oldest second the window keeps", async () => {
    const { video, press } = await liveAt(4);
    press("j");
    expect(video.currentTime).toBe(0);
  });

  it("work page-wide: a key pressed with the focus elsewhere on the page reaches the player", async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const { video, press } = await liveAt(100, <p>The description</p>);
    press("j", document.body);
    expect(video.currentTime).toBe(90);
    press("ArrowRight", screen.getByText("The description"));
    expect(video.currentTime).toBe(95);
    press(" ", document.body);
    expect(play).toHaveBeenCalled();
  });

  it("leave keys typed in a field, and keys pressed in a dialog, to them", async () => {
    const { video, press } = await liveAt(
      100,
      <>
        <input aria-label="Search" />
        <div role="dialog">
          <button type="button">Close</button>
        </div>
      </>,
    );
    press("j", screen.getByLabelText("Search"));
    expect(video.currentTime).toBe(100);
    const inDialog = screen.getByRole("button", { name: "Close" });
    act(() => {
      inDialog.focus();
    });
    press("j", inDialog);
    press("ArrowLeft", inDialog);
    expect(video.currentTime).toBe(100);
  });
});

describe("the live player", () => {
  it("has them", async () => {
    restores.push(
      stub("readyState", 4),
      stub("seekable", { length: 1, start: () => 0, end: () => 150 }),
    );
    const { container } = render(
      <LivePlayer
        view={streamView({ masterUrl: "/api/streams/v/master.m3u8" })}
        native
        stats={{ on: false, set: () => undefined }}
        quality={null}
      />,
    );
    const video = container.querySelector("video") as HTMLVideoElement;
    video.currentTime = 100;
    fireEvent(video, new Event("progress"));
    fireEvent(video, new Event("timeupdate"));
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.keyDown(document.body, { key: "j" });
    expect(video.currentTime).toBe(90);
  });
});
