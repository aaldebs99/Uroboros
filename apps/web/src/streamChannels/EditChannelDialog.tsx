import type { StreamChannel } from "@uroboros/contract";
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
import { Checkbox } from "@/components/ui/checkbox";
import { notify } from "@/components/ui/sonner";

import { type ChannelChoices, SaveFields } from "./SaveFields";

/**
 * A saved stream channel's Edit: its name, how often it is checked, notifications, and whether it
 * shows at the top of the Library while it is live. Its stream starts at the best available,
 * switched in the player.
 */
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
  const [showInLibrary, setShowInLibrary] = useState(channel.showInLibrary);
  const save = useMutation({
    mutationFn: () =>
      editChannel(channel.id, { ...choices, name: choices.name.trim(), showInLibrary }),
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
          Its name, how often it is checked, notifications, and its place in the Library.
        </DialogDescription>
        <form onSubmit={onSubmit} className="grid gap-3.5" noValidate>
          <SaveFields
            value={choices}
            onChange={setChoices}
            nameError={blank ? "Give it a name." : undefined}
          />
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <Checkbox
              checked={showInLibrary}
              onChange={(e) => {
                setShowInLibrary(e.target.checked);
              }}
            />
            Show in Library while it's live
          </label>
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
