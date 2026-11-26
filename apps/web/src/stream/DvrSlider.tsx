import { type RefObject, useEffect, useState } from "react";

import { formatDuration } from "@/downloads/format";

/**
 * Within this many seconds of the window's end, playback counts as live: hls.js holds three parts
 * back from the edge, and a part lasts up to 10 s (YouTube live's).
 */
const LIVE_WITHIN = 30;

interface Span {
  start: number;
  end: number;
  at: number;
}

function spanOf(v: HTMLVideoElement): Span | null {
  if (v.seekable.length === 0) return null;
  return {
    start: v.seekable.start(0),
    end: v.seekable.end(v.seekable.length - 1),
    at: v.currentTime,
  };
}

/**
 * A live stream's replay (docs/streams.md): a slider over what its window keeps, the video's
 * seekable range, which moves on as the stream does. The player's Live button goes back to the
 * edge; this goes anywhere before it.
 */
export function DvrSlider({
  video,
  onSeek,
}: {
  video: RefObject<HTMLVideoElement | null>;
  /** Moves playback to a second of the window: the player owns its element. */
  onSeek: (at: number) => void;
}) {
  const [span, setSpan] = useState<Span | null>(null);
  useEffect(() => {
    const v = video.current;
    if (v === null) return;
    const update = () => {
      setSpan(spanOf(v));
    };
    update();
    v.addEventListener("timeupdate", update);
    v.addEventListener("progress", update);
    v.addEventListener("durationchange", update);
    return () => {
      v.removeEventListener("timeupdate", update);
      v.removeEventListener("progress", update);
      v.removeEventListener("durationchange", update);
    };
  }, [video]);
  if (span === null || span.end <= span.start) return null;
  const behind = span.end - span.at;
  return (
    <div className="flex items-center gap-3 text-sm text-muted-foreground">
      <input
        type="range"
        aria-label="Replay"
        className="flex-1 accent-primary"
        min={Math.floor(span.start)}
        max={Math.ceil(span.end)}
        step={1}
        value={Math.round(span.at)}
        onChange={(e) => {
          onSeek(Number(e.target.value));
        }}
      />
      <span className="w-32 shrink-0 text-right tabular-nums">
        {behind <= LIVE_WITHIN ? "Live" : `${formatDuration(behind)} behind live`}
      </span>
    </div>
  );
}
