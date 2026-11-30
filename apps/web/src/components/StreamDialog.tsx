import { StreamRequest, type StreamCheck, type StreamQuality } from "@uroboros/contract";
import { useMutation } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { type SyntheticEvent, useState } from "react";

import { errorText } from "@/api/client";
import { checkStream, useStreamCheck } from "@/api/streamChannels";
import { DEFAULT_STREAM_QUALITY, streamErrorText } from "@/api/streams";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, SelectField } from "@/components/ui/field";
import { STREAM_QUALITIES, STREAM_QUALITY_LABELS } from "@/stream/qualities";
import {
  FailedOutcome,
  LiveOutcome,
  OfflineOutcome,
  VideoOutcome,
} from "@/streamChannels/CheckOutcome";

/**
 * "Stream a link", opened from the Add menu's Stream: a link and a quality, checked first
 * (docs/streams.md#checking-a-link). A live stream is watched, its channel saved to Streams or not;
 * a channel that isn't live is saved, to hear when it goes live; a video is downloaded or streamed
 * on demand, its channel saved too if wanted.
 */
export function StreamDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [checkId, setCheckId] = useState<string | null>(null);
  const done = () => {
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Stream a link</DialogTitle>
        <DialogDescription className="sr-only">
          Paste a link and pick a quality: a live stream's channel can be saved to Streams, to hear
          when it goes live.
        </DialogDescription>
        {checkId === null ? (
          <LinkForm onChecked={setCheckId} />
        ) : (
          <CheckedLink
            checkId={checkId}
            onBack={() => {
              setCheckId(null);
            }}
            onDone={done}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function LinkForm({ onChecked }: { onChecked: (checkId: string) => void }) {
  const [url, setUrl] = useState("");
  const [quality, setQuality] = useState<StreamQuality>(DEFAULT_STREAM_QUALITY);
  const [invalid, setInvalid] = useState(false);
  const check = useMutation({
    mutationFn: checkStream,
    onSuccess: (c) => {
      onChecked(c.id);
    },
  });
  const onSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = StreamRequest.safeParse({ url: url.trim(), quality });
    setInvalid(!body.success);
    if (body.success) check.mutate(body.data);
  };
  const error = invalid
    ? "Paste a web link."
    : check.error === null
      ? undefined
      : streamErrorText(check.error);
  return (
    <form onSubmit={onSubmit} className="grid gap-3.5" noValidate>
      <Field
        label="Link"
        type="url"
        inputMode="url"
        autoFocus
        autoComplete="off"
        placeholder="https://"
        value={url}
        error={error}
        onChange={(event) => {
          setUrl(event.target.value);
          setInvalid(false);
          check.reset();
        }}
      />
      <SelectField
        label="Quality"
        value={quality}
        onChange={(event) => {
          setQuality(event.target.value as StreamQuality);
        }}
      >
        {STREAM_QUALITIES.map((q) => (
          <option key={q} value={q}>
            {STREAM_QUALITY_LABELS[q]}
          </option>
        ))}
      </SelectField>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="quiet">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={check.isPending}>
          {check.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Stream
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The link's check: asked about until it says, then what it is and what to do with it. */
function CheckedLink(p: { checkId: string; onBack: () => void; onDone: () => void }) {
  const check = useStreamCheck(p.checkId);
  if (check.isError) {
    return (
      <div className="grid gap-3.5">
        <p className="text-destructive">{errorText(check.error)}</p>
        <DialogFooter>
          <Button type="button" variant="quiet" onClick={p.onBack}>
            Back
          </Button>
        </DialogFooter>
      </div>
    );
  }
  const c = check.data;
  if (c === undefined || c.outcome === null) {
    return (
      <div className="grid gap-3.5">
        <p className="flex items-center gap-2 text-muted-foreground">
          <LoaderCircle className="size-4.5 animate-spin" aria-hidden /> Checking the link…
        </p>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="quiet">
              Cancel
            </Button>
          </DialogClose>
        </DialogFooter>
      </div>
    );
  }
  return <Outcome check={{ ...c, outcome: c.outcome }} {...p} />;
}

function Outcome({
  check,
  ...p
}: {
  check: StreamCheck & { outcome: NonNullable<StreamCheck["outcome"]> };
  onBack: () => void;
  onDone: () => void;
}) {
  switch (check.outcome) {
    case "live":
    case "upcoming":
      return <LiveOutcome check={check} {...p} />;
    case "offline":
      return <OfflineOutcome check={check} {...p} />;
    case "on_demand":
      return <VideoOutcome check={check} {...p} />;
    case "not_a_stream":
    case "unsupported":
    case "failed":
      return <FailedOutcome check={{ ...check, outcome: check.outcome }} {...p} />;
  }
}
