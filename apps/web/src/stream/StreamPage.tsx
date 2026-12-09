import type { StreamVideoCodec, StreamView } from "@uroboros/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CircleAlert, CircleStop, Clock, Download } from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";

import { ApiError, errorText } from "@/api/client";
import { leaveStream, startStream, streamKey, useStream, useStreamErrorText } from "@/api/streams";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { IconAction } from "@/library/ItemActions";
import { hasNativeHls } from "@/library/playable";
import { PLAYER_BLEED, PlayerPlaceholder } from "@/library/playerFrame";
import { Suggestions } from "@/library/Suggestions";
import { WatchBack } from "@/library/WatchBack";
import { useStartDownload } from "@/downloads/useStartDownload";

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
function Waiting({ text }: { text: string }) {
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

/** Why Download VOD is grayed out: the person's download of the broadcast is under way. */
const VOD_UNDER_WAY = {
  downloading: "Already downloading this broadcast's VOD",
  waiting: "Waiting for the broadcast to end to download its VOD",
} as const satisfies Record<NonNullable<StreamView["vod"]>, string>;

/**
 * Download VOD on a live broadcast (docs/downloads.md "Live links"): the whole broadcast, from its
 * start though nobody watched it, until it ends, into the Library; where its site keeps nothing to
 * fetch the start from, its VOD once it ends.
 */
function DownloadVod({ view }: { view: StreamView }) {
  const client = useQueryClient();
  // Asked: the view says so at once, rather than at its next poll.
  const download = useStartDownload(() => {
    void client.invalidateQueries({ queryKey: streamKey(view.id) });
  });
  if (view.mode !== "live" || view.state !== "running") return null;
  return (
    <div className="grid justify-items-end gap-1">
      <IconAction
        label="Download VOD"
        icon={Download}
        disabled={download.pending || view.vod !== null}
        why={view.vod === null ? undefined : VOD_UNDER_WAY[view.vod]}
        onClick={() => {
          download.start({ url: view.url });
        }}
      />
      {download.error === null ? null : (
        <p className="text-sm text-destructive">{download.error}</p>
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
  // Here, for whichever player plays.
  const [statsOn, setStats] = useState(false);
  const stats: StatsToggle = { on: statsOn, set: setStats };
  const options = useQualityOptions(view.offers);
  const quality: QualityMenu | null =
    options.length < 2 ? null : { value: currentQuality(view), options, onSwitch };
  return (
    <div className="grid gap-2">
      {/* Edge to edge on phones, as a video's player (library/playerFrame.tsx). */}
      <div className={PLAYER_BLEED}>
        {view.mode === "live" ? (
          <LivePlayer view={view} native={native} stats={stats} quality={quality} />
        ) : (
          <OnDemandPlayer
            view={view}
            native={native}
            onJump={onJump}
            stats={stats}
            quality={quality}
          />
        )}
      </div>
      {change === null ? null : <p className="text-sm text-muted-foreground">{change.text}</p>}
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
 * it failed, under the back link to the page it was opened from. Laid out like the watch page: its
 * player 65% of the page and edge to edge on phones, the library's videos in a column beside it
 * (under it on a narrow page). Asking about it keeps it watched; leaving the page leaves
 * it.
 */
export function StreamPage({ viewId }: { viewId: string }) {
  const changes = useStreamChange(viewId);
  const stream = useStream(viewId, { fast: changes.change !== null });
  useSettled(changes, stream.data);
  useLeave(viewId);
  if (stream.isPending) {
    return (
      <Frame>
        <Waiting text="Checking the link…" />
      </Frame>
    );
  }
  const view = stream.data;
  const gone = stream.error instanceof ApiError && stream.error.status === 404;
  // A poll that fails once the stream shows (a replica restarting, the network a moment away)
  // leaves its player playing what it has, and the next poll asks again: only a stream that's gone
  // ends it.
  if (view === undefined || gone) {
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
  return (
    <Frame>
      <div className="grid gap-6 @6xl:grid-cols-[minmax(0,13fr)_minmax(18rem,7fr)]">
        <article className="grid min-w-0 content-start gap-4">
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
          <div className="grid gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold">{view.title ?? view.url}</h1>
              <Badges view={view} />
            </div>
            {/* As a watch page's row under its title: the channel, its actions on the right. */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <p className="min-w-0 grow basis-56 truncate text-sm text-muted-foreground">
                {view.channel}
              </p>
              <DownloadVod view={view} />
            </div>
          </div>
        </article>
        <aside aria-label="Suggestions" className="min-w-0">
          <Suggestions />
        </aside>
      </div>
    </Frame>
  );
}
