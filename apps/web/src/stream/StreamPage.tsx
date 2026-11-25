import type { StreamView } from "@uroboros/contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CircleAlert, CircleStop, Clock, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";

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
import { formatDuration } from "@/downloads/format";
import { hasNativeHls } from "@/library/playable";

import { LivePlayer } from "./LivePlayer";
import { OnDemandPlayer } from "./OnDemandPlayer";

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

function Badges({ view }: { view: StreamView }) {
  if (view.state === "upcoming") return <Badge tone="warning">Upcoming</Badge>;
  if (view.mode !== "live") return null;
  if (view.state === "running") return <Badge tone="success">LIVE</Badge>;
  return view.state === "ended" ? <Badge tone="muted">Ended</Badge> : null;
}

/** A video on demand's jump: sent, and shown until the new period plays. */
function useJump(view: StreamView) {
  const client = useQueryClient();
  const [jumping, setJumping] = useState<{ at: number; from: number } | null>(null);
  const period = view.period?.n ?? 0;
  if (jumping !== null && period !== jumping.from) setJumping(null);
  const jump = (at: number) => {
    setJumping({ at, from: period });
    void jumpStream(view.id, at).then((next) => {
      client.setQueryData(streamKey(view.id), next);
    });
  };
  return { jumping, jump };
}

function Playing({ view }: { view: StreamView }) {
  const native = hasNativeHls();
  const { jumping, jump } = useJump(view);
  if (view.mode === "live") {
    return <LivePlayer src={view.masterUrl ?? ""} title={view.title ?? view.url} native={native} />;
  }
  return (
    <div className="grid gap-2">
      <OnDemandPlayer key={view.period?.n ?? 0} view={view} native={native} onJump={jump} />
      {jumping === null ? null : (
        <p className="text-sm text-muted-foreground">Jumping to {formatDuration(jumping.at)}…</p>
      )}
    </div>
  );
}

/** What the page shows for the view's state. */
function Body({ view }: { view: StreamView }) {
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
        <Playing view={view} />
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

/**
 * A stream's page (docs/streams.md): its state while the link is probed, a scheduled stream's start,
 * a live stream's player (with its replay) or a video on demand's (with its whole timeline), or why
 * it failed. Asking about it keeps it watched; leaving the page leaves it.
 */
export function StreamPage({ viewId }: { viewId: string }) {
  const stream = useStream(viewId);
  useLeave(viewId);
  if (stream.isPending) return <Waiting text="Checking the link…" />;
  if (stream.isError) {
    const gone = stream.error instanceof ApiError && stream.error.status === 404;
    return (
      <EmptyState
        icon={CircleStop}
        title={gone ? "This stream is gone" : "Couldn't load the stream"}
      >
        {gone ? "It may have stopped long ago." : errorText(stream.error)}
      </EmptyState>
    );
  }
  const view = stream.data;
  return (
    <div className="mx-auto grid w-full max-w-[1280px] gap-4">
      <Body view={view} />
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold">{view.title ?? view.url}</h1>
          <Badges view={view} />
        </div>
        {view.channel === null ? null : (
          <p className="text-sm text-muted-foreground">{view.channel}</p>
        )}
      </div>
    </div>
  );
}
