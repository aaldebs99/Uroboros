import { ListPlus } from "lucide-react";
import { useState } from "react";

import { errorText } from "@/api/client";
import {
  appendToPlaylist,
  removeManyFromPlaylist,
  usePlaylistAction,
  usePlaylists,
} from "@/api/playlists";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { notify } from "@/components/ui/sonner";

import { PlaylistDialog } from "./PlaylistDialog";

/**
 * Save to playlist, for one video or several picked together (docs/library.md#editing-several-at-
 * once): the person's own playlists as checkboxes, ticked where it holds all of them and dashed
 * where it holds some. A tick adds those not in it at the end, in the order given; an untick takes
 * them all out. "New playlist" starts one with them. `holding` is each video's playlists, as the
 * caller has them now (a tile's, or the item's).
 */
export function AddToPlaylist({
  entryIds,
  holding,
  title,
  open,
  onOpenChange,
}: {
  entryIds: string[];
  holding: readonly (readonly string[])[];
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const playlists = usePlaylists();
  const [creating, setCreating] = useState(false);
  const add = usePlaylistAction(appendToPlaylist);
  const remove = usePlaylistAction(removeManyFromPlaylist);
  const mine = (playlists.data ?? []).filter((p) => p.kind === "manual");
  const held = (id: string) => holding.filter((ids) => ids.includes(id)).length;
  const fail = (error: unknown) => {
    notify.error(errorText(error));
  };
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>Save to playlist</DialogTitle>
          <DialogDescription className="line-clamp-2">{title}</DialogDescription>
          {mine.length === 0 ? (
            <p className="text-sm text-muted-foreground">You have no playlists yet.</p>
          ) : (
            <ul className="grid max-h-80 gap-0.5 overflow-y-auto">
              {mine.map((p) => {
                const n = held(p.id);
                const all = n > 0 && n === holding.length;
                return (
                  <li key={p.id}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[0.625rem] px-2 hover:bg-raised">
                      <Checkbox
                        checked={all}
                        indeterminate={n > 0 && !all}
                        disabled={add.isPending || remove.isPending}
                        onChange={(e) => {
                          if (e.target.checked) {
                            add.mutate({ id: p.id, entryIds }, { onError: fail });
                          } else {
                            remove.mutate({ id: p.id, entryIds }, { onError: fail });
                          }
                        }}
                      />
                      <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="quiet"
              onClick={() => {
                setCreating(true);
              }}
            >
              <ListPlus aria-hidden /> New playlist
            </Button>
            <DialogClose asChild>
              <Button type="button" variant="quiet">
                Done
              </Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PlaylistDialog
        open={creating}
        onOpenChange={setCreating}
        entryIds={entryIds}
        onSaved={(p) => {
          notify.success(`Saved to "${p.name}".`);
        }}
      />
    </>
  );
}
