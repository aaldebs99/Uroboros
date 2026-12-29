import type { StreamVideoCodec, StreamView } from "@uroboros/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CircleAlert, CircleStop, Clock } from "lucide-react";
import { lazy, Suspense, useContext, useEffect, useState } from "react";

import { ApiError } from "@/api/client";
import { leaveStream, startStream, useStream, useStreamErrorText } from "@/api/streams";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { hasNativeHls } from "@/library/playable";
import { PlayerPlaceholder, usePlayerBleed } from "@/library/playerFrame";
import { PlaybackContext, useInMini } from "@/playback/context";
import { usePlaybackEvents } from "@/playback/usePlaybackEvents";

import { type StreamChange, useSettled, useStreamChange } from "./streamChange";
import {
  currentQuality,
  type QualityMenu,
  type QualityOption,
  useQualityOptions,
} from "./streamQualities";
import type { StatsToggle } from "./StreamStats";
import { decodesSmoothly } from "./videoCodecs";

// The players come with hls.js, half a megabyte only streams use: loaded when a stream first plays.
const LivePlayer = lazy(() => import("./LivePlayer").then((m) => ({ default: m.LivePlayer })));
const OnDemandPlayer = lazy(() =>
  import("./OnDemandPlayer").then((m) => ({ default: m.OnDemandPlayer })),
);

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Leaves the stream when the page goes (closed, reloaded, or left), so its pull can stop. */
function useLeave(id: string): void {
  useEffect(() => {
    const leave = () => {
      leaveStream(id);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [id]);
}

/** Where the player will be, saying what it waits on: the watch page's placeholder. */
export function Waiting({ text }: { text: string }) {
  return <PlayerPlaceholder text={text} />;
}

/** Starts the same link again as a new stream (at the best available), and opens it. */
function useStartAgain(view: StreamView) {
  const navigate = useNavigate();
  return useMutation({
    mutationFn: () => startStream({ url: view.url }),
    onSuccess: (next) => {
      void navigate({ to: "/stream/$viewId", params: { viewId: next.id } });
    },
  });
}

function StartAgain({ view, label }: { view: StreamView; label: string }) {
  const streamError = useStreamErrorText();
  const again = useStartAgain(view);
  return (
    <div className="grid justify-items-center gap-2">
      <Button
        onClick={() => {
          again.mutate();
        }}
        disabled={again.isPending}
      >
        {label}
      </Button>
      {again.error === null ? null : (
        <p className="text-sm text-destructive">{streamError(again.error)}</p>
      )}
    </div>
  );
}

const CODEC_NAMES: Record<StreamVideoCodec, string> = { h264: "H.264", av1: "AV1", vp9: "VP9" };

/** Whether this browser decodes the stream's video smoothly (null while it's asked): H.264 does. */
function useDecodes(video: StreamView["video"]): boolean | null {
  const codec = video?.codec ?? "h264";
  const height = video?.height ?? 2160;
  const asked = useQuery({
    queryKey: ["decodes", codec, height],
    queryFn: () => decodesSmoothly(codec, height),
    staleTime: Infinity,
    enabled: codec !== "h264",
  });
  return codec === "h264" ? true : (asked.data ?? null);
}

/**
 * A stream started in a browser that plays its AV1 or VP9, opened in one that can't play it
 * smoothly: starting it again here picks a version this browser plays.
 */
function OtherBrowser({ view, codec }: { view: StreamView; codec: StreamVideoCodec }) {
  const streamError = useStreamErrorText();
  const again = useStartAgain(view);
  return (
    <Notice
      tone="warning"
      title={`This stream is ${CODEC_NAMES[codec]}, which this browser can't play smoothly.`}
      actions={
        <Button
          onClick={() => {
            again.mutate();
          }}
          disabled={again.isPending}
        >
          Start again for this browser
        </Button>
      }
    >
      {again.error === null
        ? "It was started in a browser that plays it. Start it again to get a version this one plays."
        : streamError(again.error)}
    </Notice>
  );
}

interface ChangeProps {
  change: StreamChange | null;
  onJump: (at: number) => void;
  onSwitch: (option: QualityOption, at?: number) => void;
}

/**
 * The stream's player, with its Quality menu where the source offers more than one, and what a
 * jump or switch waits on under it.
 */
function Playing({ view, change, onJump, onSwitch }: { view: StreamView } & ChangeProps) {
  const native = hasNativeHls();
  const bleed = usePlayerBleed();
  const mini = useInMini();
  const playback = useContext(PlaybackContext);
  const events = usePlaybackEvents({
    source: { kind: "stream", viewId: view.id },
    title: view.title ?? view.url,
    start: view.period?.fromS ?? 0,
    live: view.mode === "live",
  });
  // Here, for whichever player plays.
  const [statsOn, setStats] = useState(false);
  const stats: StatsToggle = { on: statsOn, set: setStats };
  const options = useQualityOptions(view.offers);
  const quality: QualityMenu | null =
    options.length < 2 ? null : { value: currentQuality(view), options, onSwitch };
  return (
    <div className="grid gap-2">
      {/* Edge to edge on phones, as a video's player (library/playerFrame.tsx). */}
      <div className={bleed}>
        {view.mode === "live" ? (
          <LivePlayer
            view={view}
            native={native}
            stats={stats}
            quality={quality}
            events={events}
            onFinished={playback?.finished}
          />
        ) : (
          <OnDemandPlayer
            view={view}
            native={native}
            onJump={onJump}
            stats={stats}
            quality={quality}
            events={events}
            onFinished={playback?.finished}
          />
        )}
      </div>
      {change === null || mini ? null : (
        <p className="text-sm text-muted-foreground">{change.text}</p>
      )}
    </div>
  );
}

/** The stream's player, once this browser is known to decode its video; else why not. */
function Watchable({ view, ...jump }: { view: StreamView } & ChangeProps) {
  const decodes = useDecodes(view.video);
  if (decodes === null) return <Waiting text="Starting the stream…" />;
  if (!decodes && view.video !== null) return <OtherBrowser view={view} codec={view.video.codec} />;
  return (
    <Suspense fallback={<Waiting text="Starting the stream…" />}>
      <Playing view={view} {...jump} />
    </Suspense>
  );
}

/** What the page shows for the view's state. */
function Body({ view, ...jump }: { view: StreamView } & ChangeProps) {
  switch (view.state) {
    case "probing":
      return <Waiting text="Checking the link…" />;
    case "queued":
    case "starting":
      return <Waiting text="Starting the stream…" />;
    case "running":
    case "ended":
      return view.masterUrl === null ? (
        <Waiting text="Starting the stream…" />
      ) : (
        <Watchable view={view} {...jump} />
      );
    case "upcoming":
      return (
        <EmptyState
          icon={Clock}
          title={
            view.releaseAt === null
              ? "Starts soon"
              : `Starts ${when.format(new Date(view.releaseAt))}`
          }
        >
          It starts by itself while this page is open.
        </EmptyState>
      );
    case "failed":
      return (
        <EmptyState
          icon={CircleAlert}
          title="This stream failed"
          action={<StartAgain view={view} label="Try again" />}
        >
          {view.error?.message ?? "The stream failed."}
        </EmptyState>
      );
    case "stopped":
      return (
        <EmptyState
          icon={CircleStop}
          title="This stream stopped"
          action={<StartAgain view={view} label="Start it again" />}
        >
          Nobody was watching it, so its parts are gone.
        </EmptyState>
      );
  }
}

/** What the mini player says of a stream that isn't playing, in place of its page's words. */
function miniNote(view: StreamView): string | null {
  switch (view.state) {
    case "probing":
    case "queued":
    case "starting":
      return "Starting the stream…";
    case "running":
    case "ended":
      return null;
    case "upcoming":
      return "Hasn't started yet";
    case "failed":
      return "This stream failed";
    case "stopped":
      return "This stream stopped";
  }
}

/**
 * A stream's player with everything that goes on wherever it shows, on its page or in the mini
 * player: asking about it keeps it watched, its jumps and quality switches, and leaving it once
 * the player closes.
 */
export function StreamPlayback({ viewId }: { viewId: string }) {
  const playback = useContext(PlaybackContext);
  const mini = useInMini();
  const changes = useStreamChange(viewId);
  const stream = useStream(viewId, { fast: changes.change !== null });
  useSettled(changes, stream.data);
  useLeave(viewId);
  const gone = stream.error instanceof ApiError && stream.error.status === 404;
  const view = stream.data;
  const note = view === undefined ? null : miniNote(view);
  useEffect(() => {
    if (gone) playback?.finished();
  }, [gone, playback]);
  const title = view === undefined ? null : (view.title ?? view.url);
  useEffect(() => {
    playback?.status.set({ title, note });
  }, [playback, title, note]);
  if (view === undefined) return <Waiting text="Checking the link…" />;
  // The mini player says it beside the picture, which has no room for a page's words.
  if (mini && (view.state === "failed" || view.state === "stopped" || view.state === "upcoming")) {
    return <div className="aspect-video bg-raised" />;
  }
  return (
    <Body
      view={view}
      change={changes.change}
      onJump={(at) => {
        changes.jump(view, at);
      }}
      onSwitch={(option, at) => {
        changes.switchTo(view, option, at);
      }}
    />
  );
}
