import { CLIP_NAME_CHARS, type SavedClip } from "@uroboros/contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";

import { errorText } from "@/api/client";
import { renameClip, savedClipsKey } from "@/api/savedClips";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { notify } from "@/components/ui/sonner";

/**
 * Names a saved clip (docs/sharing.md#clips): the clip's own name, apart from its video's title,
 * which Edit details changes. Left empty, the clip goes by the video's title again.
 */
export function RenameClipDialog({
  clip,
  open,
  onOpenChange,
}: {
  clip: SavedClip;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const [name, setName] = useState(clip.name ?? "");
  const rename = useMutation({
    mutationFn: (next: string | null) => renameClip(clip.id, next),
    onSettled: () => client.invalidateQueries({ queryKey: savedClipsKey }),
  });
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = name.trim();
    rename.mutate(next === "" ? null : next, {
      onSuccess: () => {
        onOpenChange(false);
      },
      onError: (error: unknown) => {
        notify.error(`Could not rename the clip: ${errorText(error)}`);
      },
    });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Rename clip</DialogTitle>
        <DialogDescription>
          A clip of {clip.entry.title}. Its name is the clip&apos;s own: the video keeps its title.
        </DialogDescription>
        <form className="grid gap-3.5" onSubmit={submit}>
          <Field
            label="Name"
            maxLength={CLIP_NAME_CHARS}
            value={name}
            help="Leave it empty to use the video's title."
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="quiet">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={rename.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
