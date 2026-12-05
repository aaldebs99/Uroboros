import { useNavigate } from "@tanstack/react-router";
import { CircleAlert, CircleStop, LoaderCircle } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { useStreamChannels, watchChannel } from "@/api/streamChannels";
import { useStreamErrorText } from "@/api/streams";
import { BackLink } from "@/components/ui/back-link";
import { EmptyState } from "@/components/ui/empty-state";

function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="grid w-full content-start gap-6">
      <BackLink to="/streams">Streams</BackLink>
      {children}
    </section>
  );
}

/**
 * `/streams/<id>/watch` (docs/streams.md#channels), where a "<channel> is live" notice and a saved
 * channel's row lead: starts watching the channel at its live link, once, and puts the stream's
 * page in its place, which says if it isn't live after all.
 */
export function WatchChannel({ channelId }: { channelId: string }) {
  const streamError = useStreamErrorText();
  const channels = useStreamChannels();
  const navigate = useNavigate();
  // Once: React may run the effect twice, and a second start would be a second stream.
  const started = useRef(false);
  const [error, setError] = useState<unknown>(null);
  const channel = channels.data?.find((c) => c.id === channelId);
  useEffect(() => {
    if (started.current || channel === undefined) return;
    started.current = true;
    watchChannel(channel.id)
      .then((view) =>
        navigate({ to: "/stream/$viewId", params: { viewId: view.id }, replace: true }),
      )
      .catch((err: unknown) => {
        setError(err);
      });
  }, [channel, navigate]);
  const failed = error ?? (channels.isError ? channels.error : null);
  if (failed !== null) {
    return (
      <Frame>
        <EmptyState icon={CircleAlert} title="Couldn't start the stream">
          {streamError(failed)}
        </EmptyState>
      </Frame>
    );
  }
  if (channels.isSuccess && channel === undefined) {
    return (
      <Frame>
        <EmptyState icon={CircleStop} title="This channel is gone">
          It isn't among your Streams any more.
        </EmptyState>
      </Frame>
    );
  }
  return (
    <Frame>
      <p className="flex items-center gap-2 text-muted-foreground">
        <LoaderCircle className="size-4.5 animate-spin" aria-hidden />
        Starting {channel?.name ?? "the stream"}…
      </p>
    </Frame>
  );
}
