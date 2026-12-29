import type { StreamView } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { CircleStop, Download } from "lucide-react";
import type { ReactNode } from "react";

import { ApiError, errorText } from "@/api/client";
import { streamKey, useStream } from "@/api/streams";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { useStartDownload } from "@/downloads/useStartDownload";
import { IconAction } from "@/library/ItemActions";
import { Suggestions } from "@/library/Suggestions";
import { WatchBack } from "@/library/WatchBack";
import { useEnterPlayback } from "@/playback/context";
import { PlayerSlot } from "@/playback/PlayerSlot";
import { VOD_UNDER_WAY } from "@/streamChannels/downloadVod";

import { Waiting } from "./StreamPlayback";

/** A stream's page gives its player nothing of its own. */
const NO_PROPS = { seek: null };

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
 * (under it on a narrow page). The player asks about it, which keeps it watched, and leaves it once it
 * closes: with the page, unless it goes on in the mini player.
 */
export function StreamPage({ viewId }: { viewId: string }) {
  const source = { kind: "stream", viewId } as const;
  useEnterPlayback(source);
  // The player asks about it, for as long as it plays (`StreamPlayback`); the page only reads that.
  const stream = useStream(viewId, { follow: false });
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
          <PlayerSlot source={source} page={NO_PROPS} />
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
