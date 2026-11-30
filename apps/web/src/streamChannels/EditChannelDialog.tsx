import type { StreamChannel, StreamQuality } from "@uroboros/contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type SyntheticEvent, useState } from "react";

import { errorText } from "@/api/client";
import { editChannel, streamChannelsKey } from "@/api/streamChannels";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { SelectField } from "@/components/ui/field";
import { notify } from "@/components/ui/sonner";
import { STREAM_QUALITIES, STREAM_QUALITY_LABELS } from "@/stream/qualities";

import { type ChannelChoices, SaveFields } from "./SaveFields";

/** A saved stream channel's Edit: its name, the quality it plays at, how often it is checked, and notifications. */
export function EditChannelDialog({
  channel,
  onOpenChange,
}: {
  channel: StreamChannel;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const [choices, setChoices] = useState<ChannelChoices>({
    name: channel.name,
    checkMinutes: channel.checkMinutes,
    notify: channel.notify,
  });
  const [quality, setQuality] = useState<StreamQuality>(channel.quality);
  const save = useMutation({
    mutationFn: () => editChannel(channel.id, { ...choices, name: choices.name.trim(), quality }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: streamChannelsKey });
      notify.success("Saved", { detail: choices.name.trim() });
      onOpenChange(false);
    },
  });
  const blank = choices.name.trim() === "";
  const onSubmit = (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!blank) save.mutate();
  };
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Edit {channel.name}</DialogTitle>
        <DialogDescription className="sr-only">
          Its name, the quality it plays at, how often it is checked, and notifications.
        </DialogDescription>
        <form onSubmit={onSubmit} className="grid gap-3.5" noValidate>
          <SaveFields
            value={choices}
            onChange={setChoices}
            nameError={blank ? "Give it a name." : undefined}
          />
          <SelectField
            label="Quality"
            value={quality}
            onChange={(e) => {
              setQuality(e.target.value as StreamQuality);
            }}
          >
            {STREAM_QUALITIES.map((q) => (
              <option key={q} value={q}>
                {STREAM_QUALITY_LABELS[q]}
              </option>
            ))}
          </SelectField>
          {save.error === null ? null : (
            <p className="text-sm text-destructive">{errorText(save.error)}</p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="quiet">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={blank || save.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
