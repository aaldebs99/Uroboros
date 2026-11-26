import { StreamRequest, type StreamQuality } from "@uroboros/contract";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { LoaderCircle } from "lucide-react";
import { type SyntheticEvent, useState } from "react";

import { DEFAULT_STREAM_QUALITY, startStream, streamErrorText } from "@/api/streams";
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

/**
 * The qualities a stream offers, best first: video is never encoded, so the tallest H.264 there is,
 * or up to each height.
 */
const QUALITIES: { value: StreamQuality; label: string }[] = [
  { value: "best", label: "Best available" },
  { value: "1080", label: "Best up to 1080p" },
  { value: "720", label: "720p" },
  { value: "480", label: "480p" },
  { value: "audio", label: "Audio only" },
];

/**
 * "Stream a link", opened from the Add menu's Stream: a link and a quality, then the stream's page
 * (docs/streams.md). A live stream follows its live edge with a replay; anything else plays start
 * to finish without being saved.
 */
export function StreamDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Stream a link</DialogTitle>
        <DialogDescription className="sr-only">
          Paste a link and pick a quality to watch it without saving it.
        </DialogDescription>
        <StreamForm
          onDone={() => {
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function StreamForm({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate();
  const [url, setUrl] = useState("");
  const [quality, setQuality] = useState<StreamQuality>(DEFAULT_STREAM_QUALITY);
  const [invalid, setInvalid] = useState(false);
  const start = useMutation({
    mutationFn: startStream,
    onSuccess: (view) => {
      onDone();
      void navigate({ to: "/stream/$viewId", params: { viewId: view.id } });
    },
  });
  const onSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = StreamRequest.safeParse({ url: url.trim(), quality });
    setInvalid(!body.success);
    if (body.success) start.mutate(body.data);
  };
  const error = invalid
    ? "Paste an http or https link."
    : start.error === null
      ? undefined
      : streamErrorText(start.error);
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
          start.reset();
        }}
      />
      <SelectField
        label="Quality"
        value={quality}
        onChange={(event) => {
          setQuality(event.target.value as StreamQuality);
        }}
      >
        {QUALITIES.map((q) => (
          <option key={q.value} value={q.value}>
            {q.label}
          </option>
        ))}
      </SelectField>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="quiet">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={start.isPending}>
          {start.isPending ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          {start.isPending ? "Starting…" : "Stream"}
        </Button>
      </DialogFooter>
    </form>
  );
}
