import type { StreamChannel } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Plus, Radio } from "lucide-react";
import { type ReactNode, useState } from "react";

import { errorText } from "@/api/client";
import {
  checkChannelNow,
  removeChannel,
  streamChannelsKey,
  useStreamChannels,
} from "@/api/streamChannels";
import { StreamDialog } from "@/components/StreamDialog";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { TileSkeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/sonner";
import { tileGrid } from "@/library/VideoTile";

import { useDownloadVod } from "./downloadVod";
import { EditChannelDialog } from "./EditChannelDialog";
import { type ChannelActions, StreamChannelTile } from "./StreamChannelTile";
import { useLookAtChannels } from "./useLookAtChannels";

/** After Check now, when to look again: a check that changed nothing sends no nudge. */
const RECHECK_AFTER_MS = 5000;

/**
 * The tile actions: watching, downloading a live one's VOD, checking now, editing and removing, each
 * refreshing the list.
 */
function useChannelActions(): ChannelActions & { dialogs: ReactNode } {
  const client = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const downloadVod = useDownloadVod();
  const [editing, setEditing] = useState<StreamChannel | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: streamChannelsKey });
  const run = (work: Promise<unknown>, done: string) => {
    work
      .then(refresh)
      .then(() => {
        notify.success(done);
      })
      .catch((err: unknown) => {
        notify.error(errorText(err));
      });
  };
  return {
    watch: (ch) => {
      void navigate({ to: "/streams/$channelId/watch", params: { channelId: ch.id } });
    },
    downloadVod,
    check: (ch) => {
      run(checkChannelNow(ch.id), `Checking ${ch.name}.`);
      setTimeout(() => {
        void refresh();
      }, RECHECK_AFTER_MS);
    },
    edit: setEditing,
    remove: (ch) => {
      confirm.ask({
        title: `Remove ${ch.name}?`,
        description: "You won't hear when it goes live any more.",
        confirmLabel: "Remove",
        destructive: true,
        onConfirm: () => {
          run(removeChannel(ch.id), `Removed ${ch.name}.`);
        },
      });
    },
    dialogs: (
      <>
        {confirm.dialog}
        {editing === null ? null : (
          <EditChannelDialog
            channel={editing}
            onOpenChange={(open) => {
              if (!open) setEditing(null);
            }}
          />
        )}
      </>
    ),
  };
}

/**
 * Streams (docs/streams.md#channels): the live channels the person saved, as tiles laid out as the
 * Library's videos are, those live now first, each checked in the background at its own rate;
 * opening one watches it.
 */
export function StreamChannelsPage() {
  const channels = useStreamChannels();
  useLookAtChannels(true);
  const actions = useChannelActions();
  const [adding, setAdding] = useState(false);
  const list = channels.data ?? [];
  const add = (
    <Button
      onClick={() => {
        setAdding(true);
      }}
    >
      <Plus aria-hidden /> Add channel
    </Button>
  );
  return (
    <section className="grid w-full grid-cols-1 gap-6">
      <PageHeader
        title="Streams"
        description="Live channels you follow, and who's live now."
        action={list.length > 0 ? add : undefined}
      />
      {channels.isError ? <p className="text-destructive">{errorText(channels.error)}</p> : null}
      {channels.isPending ? (
        <div aria-busy="true" aria-label="Loading your channels" className={tileGrid}>
          {Array.from({ length: 4 }, (_, i) => (
            <TileSkeleton key={i} />
          ))}
        </div>
      ) : channels.isSuccess && list.length === 0 ? (
        <EmptyState icon={Radio} title="No channels yet" action={add}>
          Paste a live stream or a channel's link: Uroboros checks whether it's live, and tells you
          when it goes live.
        </EmptyState>
      ) : (
        <ul className={tileGrid} aria-label="Channels">
          {list.map((ch) => (
            <StreamChannelTile key={ch.id} channel={ch} actions={actions} />
          ))}
        </ul>
      )}
      {actions.dialogs}
      {adding ? <StreamDialog open onOpenChange={setAdding} /> : null}
    </section>
  );
}
