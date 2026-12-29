import { useEffect, useRef } from "react";

/**
 * The library's player for tests of what outlives a page (docs/library.md "Mini player"), as
 * `vi.mock("@/library/Player", () => import("@/test/videoPlayer"))`: a bare video element, which
 * tells the page of its playback as the real player does. jsdom plays nothing, so `plays` and the
 * others make the element say it did.
 */
export function Player(props: {
  title: string;
  start: number;
  onVideo?: (video: HTMLVideoElement | null) => void;
  onTime: (at: number, duration: number) => void;
  onPause: (at: number, duration: number) => void;
  onEnded: (at: number, duration: number) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const now = useRef(props);
  useEffect(() => {
    now.current = props;
  });
  const { onVideo } = props;
  useEffect(() => {
    onVideo?.(video.current);
    return () => onVideo?.(null);
  }, [onVideo]);
  useEffect(() => {
    const el = video.current;
    if (el === null) return;
    const tell = (name: "onTime" | "onPause" | "onEnded") => () => {
      now.current[name](el.currentTime, 596);
    };
    el.addEventListener("timeupdate", tell("onTime"));
    el.addEventListener("pause", tell("onPause"));
    el.addEventListener("ended", tell("onEnded"));
  }, []);
  return <video ref={video} data-testid="video" data-start={props.start} title={props.title} />;
}

function be(video: HTMLVideoElement, is: Partial<Record<"paused" | "ended", boolean>>) {
  for (const [name, value] of Object.entries(is)) {
    Object.defineProperty(video, name, { configurable: true, value });
  }
}

export function plays(video: HTMLVideoElement): void {
  be(video, { paused: false, ended: false });
  video.dispatchEvent(new Event("play"));
}

export function pauses(video: HTMLVideoElement): void {
  be(video, { paused: true });
  video.dispatchEvent(new Event("pause"));
}

export function reaches(video: HTMLVideoElement, at: number): void {
  Object.defineProperty(video, "currentTime", { configurable: true, value: at });
  video.dispatchEvent(new Event("timeupdate"));
}

export function ends(video: HTMLVideoElement): void {
  be(video, { paused: true, ended: true });
  video.dispatchEvent(new Event("ended"));
}
