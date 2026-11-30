import type { StreamVideoCodec, StreamView } from "@uroboros/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CircleAlert, CircleStop, Clock, LoaderCircle } from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";

import { ApiError, errorText } from "@/api/client";
import {
  jumpStream,
  leaveStream,
  startStream,
  streamErrorText,
  streamKey,
  useStream,
} from "@/api/streams";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { notify } from "@/components/ui/sonner";
import { formatDuration } from "@/downloads/format";
import { hasNativeHls } from "@/library/playable";
import { Suggestions } from "@/library/Suggestions";
import { WatchBack } from "@/library/WatchBack";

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

function Waiting({ text }: { text: string }) {
  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-[0.75rem] bg-raised text-muted-foreground">
      <LoaderCircle className="size-6 animate-spin" aria-hidden />
      <p>{text}</p>
    </div>
  );
}

/** Starts the same link again as a new stream, and opens it. */
function useStartAgain(view: StreamView) {
  const navigate = useNavigate();
  return useMutation({
    mutationFn: () => startStream({ url: view.url, quality: view.quality }),
    onSuccess: (next) => {
      void navigate({ to: "/stream/$viewId", params: { viewId: next.id } });
    },
  });
}

function StartAgain({ view, label }: { view: StreamView; label: string }) {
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
        <p className="text-sm text-destructive">{streamErrorText(again.error)}</p>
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
        : streamErrorText(again.error)}
    </Notice>
  );
}

function Badges({ view }: { view: StreamView }) {
  if (view.state === "upcoming") return <Badge tone="warning">Upcoming</Badge>;
  if (view.mode !== "live") return null;
  if (view.state === "running") return <Badge tone="success">LIVE</Badge>;
  return view.state === "ended" ? <Badge tone="muted">Ended</Badge> : null;
}

interface Jumping {
  at: number;
  /** The period playing when it was asked for: another one playing means it landed. */
  from: number;
}

/** A video on demand's jump: sent, and shown until the new period plays, or why it failed. */
function useJump(id: string) {
  const client = useQueryClient();
  const [jumping, setJumping] = useState<Jumping | null>(null);
  const jump = (at: number, from: number) => {
    setJumping({ at, from });
    jumpStream(id, at)
      .then((next) => {
        client.setQueryData(streamKey(id), next);
      })
      .catch((err: unknown) => {
        setJumping(null);
        notify.error(streamErrorText(err));
      });
  };
  /** Called with the period playing: the jump is over once it changed. */
  const settle = (period: number) => {
    if (jumping !== null && period !== jumping.from) setJumping(null);
  };
  return { jumping, jump, settle };
}

interface JumpProps {
  jumping: Jumping | null;
  onJump: (at: number) => void;
}

function Playing({ view, jumping, onJump }: { view: StreamView } & JumpProps) {
  const native = hasNativeHls();
  // Here rather than in the player, which a video on demand's jump loads again.
  const [statsOn, setStats] = useState(false);
  const stats: StatsToggle = { on: statsOn, set: setStats };
  if (view.mode === "live") {
    return <LivePlayer view={view} native={native} stats={stats} />;
  }
  return (
    <div className="grid gap-2">
      <OnDemandPlayer
        key={view.period?.n ?? 0}
        view={view}
        native={native}
        onJump={onJump}
        stats={stats}
      />
      {jumping === null ? null : (
        <p className="text-sm text-muted-foreground">Jumping to {formatDuration(jumping.at)}…</p>
      )}
    </div>
  );
}

/** The stream's player, once this browser is known to decode its video; else why not. */
function Watchable({ view, ...jump }: { view: StreamView } & JumpProps) {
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
function Body({ view, ...jump }: { view: StreamView } & JumpProps) {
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

/** Every state of a stream's page, its back link above, as a watch page has (`WatchBack`). */
function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="@container grid w-full content-start gap-6">
      <WatchBack />
      {children}
    </div>
  );
}

/**
 * A stream's page (docs/streams.md): its state while the link is probed, a scheduled stream's start,
 * a live stream's player (with its replay) or a video on demand's (with its whole timeline), or why
 * it failed, under the back link to the page it was opened from. Laid out like the watch page, its
 * player a little smaller (60% of the page rather than 65%), the library's videos in a column
 * beside it (under it on a narrow page). Asking about it keeps it watched; leaving the page leaves
 * it.
 */
export function StreamPage({ viewId }: { viewId: string }) {
  const { jumping, jump, settle } = useJump(viewId);
  const stream = useStream(viewId, { fast: jumping !== null });
  useLeave(viewId);
  const period = stream.data?.period?.n ?? 0;
  settle(period);
  if (stream.isPending) {
    return (
      <Frame>
        <Waiting text="Checking the link…" />
      </Frame>
    );
  }
  if (stream.isError) {
    const gone = stream.error instanceof ApiError && stream.error.status === 404;
    return (
      <Frame>
        <EmptyState
          icon={CircleStop}
          title={gone ? "This stream is gone" : "Couldn't load the stream"}
        >
          {gone ? "It may have stopped long ago." : errorText(stream.error)}
        </EmptyState>
      </Frame>
    );
  }
  const view = stream.data;
  return (
    <Frame>
      <div className="grid gap-6 @6xl:grid-cols-[minmax(0,3fr)_minmax(18rem,2fr)]">
        <article className="grid min-w-0 content-start gap-4">
          <Body
            view={view}
            jumping={jumping}
            onJump={(at) => {
              jump(at, period);
            }}
          />
          <div className="grid gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold">{view.title ?? view.url}</h1>
              <Badges view={view} />
            </div>
            {view.channel === null ? null : (
              <p className="text-sm text-muted-foreground">{view.channel}</p>
            )}
          </div>
        </article>
        <aside aria-label="Suggestions" className="min-w-0">
          <Suggestions />
        </aside>
      </div>
    </Frame>
  );
}
