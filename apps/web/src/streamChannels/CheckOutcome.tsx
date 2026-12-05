import type { StreamCheck } from "@uroboros/contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";

import { saveChannel, streamChannelsKey, watchCheck } from "@/api/streamChannels";
import { useStreamErrorText } from "@/api/streams";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { notify } from "@/components/ui/sonner";
import { useStartDownload } from "@/downloads/useStartDownload";

import { DEFAULT_RATE, rateOf } from "./checkRate";
import { type ChannelChoices, SaveFields } from "./SaveFields";

/**
 * What a checked link is, in the Stream dialog (docs/streams.md#checking-a-link), and what to do
 * with it: watch a live stream, saving its channel or not; save a channel that isn't live; download
 * or stream a video, or save its channel; or why it can't be streamed.
 */

interface OutcomeProps {
  check: StreamCheck;
  onBack: () => void;
  onDone: () => void;
}

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const choicesFor = (name: string): ChannelChoices => ({
  name,
  checkMinutes: rateOf(DEFAULT_RATE),
  notify: true,
});

/** Watches the checked link, opening its stream's page. */
function useWatch(checkId: string, onDone: () => void) {
  const navigate = useNavigate();
  return useMutation({
    mutationFn: () => watchCheck(checkId),
    onSuccess: (view) => {
      onDone();
      void navigate({ to: "/stream/$viewId", params: { viewId: view.id } });
    },
  });
}

/** Saves the checked link's channel, the Streams list refreshed; says so unless `quiet`. */
function useSave(checkId: string) {
  const client = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: ({ choices }: { choices: ChannelChoices; quiet: boolean }) =>
      saveChannel({ checkId, ...choices, name: choices.name.trim() }),
    onSuccess: (saved, { quiet }) => {
      void client.invalidateQueries({ queryKey: streamChannelsKey });
      if (quiet) return;
      notify.success("Saved to Streams", {
        detail: saved.name,
        action: {
          label: "View",
          onClick: () => {
            void navigate({ href: "/streams" });
          },
        },
      });
    },
  });
}

function Failure({ error }: { error: unknown }) {
  const streamError = useStreamErrorText();
  if (error === null || error === undefined) return null;
  return <p className="text-sm text-destructive">{streamError(error)}</p>;
}

/** The link's broadcast: its state, its channel, and its title. */
function Summary({ check, state }: { check: StreamCheck; state: ReactNode }) {
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {state}
        {check.channel === null ? null : <span className="font-medium">{check.channel.name}</span>}
      </div>
      {check.title === null ? null : (
        <p className="line-clamp-2 text-sm text-muted-foreground">{check.title}</p>
      )}
    </div>
  );
}

/** The channel can be saved: none known, or saved already, says why not. */
const savable = (check: StreamCheck) => check.channel !== null && check.channel.savedId === null;

function SavedAlready({ check }: { check: StreamCheck }) {
  if (check.channel?.savedId == null) return null;
  return <p className="text-sm text-muted-foreground">It's in your Streams.</p>;
}

/** A live or scheduled stream: watch it, saving its channel first or not. */
export function LiveOutcome({ check, onBack, onDone }: OutcomeProps) {
  const [choices, setChoices] = useState(() => choicesFor(check.channel?.name ?? ""));
  const watch = useWatch(check.id, onDone);
  const save = useSave(check.id);
  const canSave = savable(check);
  const blankName = choices.name.trim() === "";
  const state =
    check.outcome === "upcoming" ? (
      <Badge tone="warning">
        {check.releaseAt === null ? "Upcoming" : `Starts ${when.format(new Date(check.releaseAt))}`}
      </Badge>
    ) : (
      <Badge tone="success">LIVE</Badge>
    );
  return (
    <div className="grid gap-3.5">
      <Summary check={check} state={state} />
      {canSave ? (
        <SaveFields value={choices} onChange={setChoices} />
      ) : (
        <SavedAlready check={check} />
      )}
      <Failure error={save.error ?? watch.error} />
      <DialogFooter className="flex-wrap">
        <Button type="button" variant="quiet" onClick={onBack}>
          Back
        </Button>
        {canSave ? (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={watch.isPending}
              onClick={() => {
                watch.mutate();
              }}
            >
              Just watch
            </Button>
            <Button
              type="button"
              disabled={blankName || save.isPending || watch.isPending}
              onClick={() => {
                // Saved already, its watch refused (at the limit, say): watch alone this time.
                if (save.isSuccess) {
                  watch.mutate();
                  return;
                }
                save.mutate(
                  { choices, quiet: true },
                  {
                    onSuccess: () => {
                      watch.mutate();
                    },
                  },
                );
              }}
            >
              Save and watch
            </Button>
          </>
        ) : (
          <Button
            type="button"
            disabled={watch.isPending}
            onClick={() => {
              watch.mutate();
            }}
          >
            Watch
          </Button>
        )}
      </DialogFooter>
    </div>
  );
}

/** A channel that isn't live right now: save it, to hear when it goes live. */
export function OfflineOutcome({ check, onBack, onDone }: OutcomeProps) {
  const [choices, setChoices] = useState(() => choicesFor(check.channel?.name ?? ""));
  const save = useSave(check.id);
  const canSave = savable(check);
  const name = check.channel?.name ?? "This channel";
  return (
    <div className="grid gap-3.5">
      <p>{name} isn't live right now.</p>
      {canSave ? (
        <SaveFields value={choices} onChange={setChoices} />
      ) : (
        <SavedAlready check={check} />
      )}
      <Failure error={save.error} />
      <DialogFooter>
        <Button type="button" variant="quiet" onClick={onBack}>
          Back
        </Button>
        {canSave ? (
          <Button
            type="button"
            disabled={choices.name.trim() === "" || save.isPending}
            onClick={() => {
              save.mutate({ choices, quiet: false }, { onSuccess: onDone });
            }}
          >
            Save channel
          </Button>
        ) : null}
      </DialogFooter>
    </div>
  );
}

/**
 * "Save <channel> to Streams" for a link that isn't live, in the dialog's body above its actions:
 * its defaults, the name the site gives.
 */
function SaveItsChannel({ check, onDone }: { check: StreamCheck; onDone: () => void }) {
  const save = useSave(check.id);
  if (!savable(check) || check.channel === null) return null;
  const { name } = check.channel;
  return (
    <div className="grid justify-items-start gap-1">
      <Button
        type="button"
        variant="secondary"
        size="compact"
        disabled={save.isPending}
        onClick={() => {
          save.mutate({ choices: choicesFor(name), quiet: false }, { onSuccess: onDone });
        }}
      >
        <Plus aria-hidden /> Save {name} to Streams
      </Button>
      {save.error === null ? null : <Failure error={save.error} />}
    </div>
  );
}

/** A video, not a live stream: download it, stream it on demand, or save its channel. */
export function VideoOutcome({ check, onBack, onDone }: OutcomeProps) {
  const watch = useWatch(check.id, onDone);
  const download = useStartDownload(onDone);
  return (
    <div className="grid gap-3.5">
      <Summary check={check} state={<Badge>Video</Badge>} />
      <p className="text-sm text-muted-foreground">
        This is a video, not a live stream. Download it, or stream it without saving it.
      </p>
      <SaveItsChannel check={check} onDone={onDone} />
      <Failure error={watch.error} />
      {download.error === null ? null : (
        <p className="text-sm text-destructive">{download.error}</p>
      )}
      <DialogFooter>
        <Button type="button" variant="quiet" onClick={onBack}>
          Back
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={download.pending}
          onClick={() => {
            download.start({ url: check.url });
          }}
        >
          Download
        </Button>
        <Button
          type="button"
          disabled={watch.isPending}
          onClick={() => {
            watch.mutate();
          }}
        >
          Stream it
        </Button>
      </DialogFooter>
    </div>
  );
}

const FAILED: Record<"not_a_stream" | "unsupported" | "failed", string> = {
  not_a_stream: "This link is a playlist, or a page that isn't a stream: open one of its videos.",
  unsupported: "This stream has no version this browser can play.",
  failed: "This link couldn't be checked.",
};

/** Why the link can't be streamed; its channel may still be saved. */
export function FailedOutcome({
  check,
  onBack,
  onDone,
}: OutcomeProps & { check: StreamCheck & { outcome: keyof typeof FAILED } }) {
  return (
    <div className="grid gap-3.5">
      <p className="text-destructive">{check.error?.message ?? FAILED[check.outcome]}</p>
      <SaveItsChannel check={check} onDone={onDone} />
      <DialogFooter>
        <Button type="button" variant="quiet" onClick={onBack}>
          Try another link
        </Button>
      </DialogFooter>
    </div>
  );
}
