import type { LibraryPageEntry } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, ListPlus, Pencil, Trash2 } from "lucide-react";
import type { ReactNode } from "react";

import { errorText } from "@/api/client";
import { bulkEditEntries, bulkRemoveEntries } from "@/api/library";
import { useConfirm } from "@/components/ui/confirm";
import type { SelectionAction } from "@/components/ui/selection-bar";
import { notify } from "@/components/ui/sonner";
import type { Selection } from "@/lib/useSelection";

import { removeManyDescription } from "./removeText";

export const videos = (n: number) => `${String(n)} video${n === 1 ? "" : "s"}`;

const watched = (e: LibraryPageEntry) => e.progress?.watched ?? false;
/** Unwatched with nowhere to forget: Mark as unwatched would change nothing (as `entryMenu.ts`). */
const fresh = (e: LibraryPageEntry) => !watched(e) && (e.progress?.position ?? 0) <= 0;

/**
 * The selection bar's actions on the picked videos (docs/library.md#editing-several-at-once): Edit
 * and Save to playlist in dialogs of their own (`onEdit`, `onSaveToPlaylist`); Mark as watched on
 * those not watched and Mark as unwatched on those started (each off when none would change); and
 * Remove, asked first. Each goes all or nothing, and refreshes the library.
 */
export function useEntryBulkActions(
  selection: Selection,
  entries: readonly LibraryPageEntry[],
  { onEdit, onSaveToPlaylist }: { onEdit: () => void; onSaveToPlaylist: () => void },
): { actions: SelectionAction[]; dialog: ReactNode } {
  const client = useQueryClient();
  const confirm = useConfirm();
  const picked = entries.filter((e) => selection.has(e.id));
  const unwatched = picked.filter((e) => !watched(e));
  const started = picked.filter((e) => !fresh(e));
  const run = (work: Promise<unknown>, done: string) => {
    work
      .then(() => client.invalidateQueries({ queryKey: ["api", "library"] }))
      .then(() => {
        notify.success(done);
      })
      .catch((err: unknown) => {
        notify.error(errorText(err));
      });
  };
  const mark = (list: LibraryPageEntry[], to: boolean) => () => {
    run(
      bulkEditEntries(list.map((e) => ({ id: e.id, patch: { watched: to } }))),
      `Marked ${videos(list.length)} as ${to ? "watched" : "unwatched"}.`,
    );
  };
  const remove = () => {
    const ids = picked.map((e) => e.id);
    confirm.ask({
      title: `Remove ${videos(ids.length)}?`,
      description: removeManyDescription(picked.map((e) => e.origin)),
      confirmLabel: "Remove",
      destructive: true,
      onConfirm: () => {
        run(bulkRemoveEntries(ids), `Removed ${videos(ids.length)}.`);
        selection.stop();
      },
    });
  };
  return {
    actions: [
      { label: "Edit", icon: Pencil, primary: true, onSelect: onEdit },
      { label: "Save to playlist", icon: ListPlus, onSelect: onSaveToPlaylist },
      {
        label: "Mark as watched",
        icon: Eye,
        disabled: unwatched.length === 0,
        onSelect: mark(unwatched, true),
      },
      {
        label: "Mark as unwatched",
        icon: EyeOff,
        disabled: started.length === 0,
        onSelect: mark(started, false),
      },
      { label: "Remove", icon: Trash2, destructive: true, onSelect: remove },
    ],
    dialog: confirm.dialog,
  };
}
