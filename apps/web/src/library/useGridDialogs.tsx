import type { LibraryPageEntry } from "@uroboros/contract";
import { useState, type ReactNode } from "react";

import type { Selection } from "@/lib/useSelection";

import { AddToPlaylist } from "./AddToPlaylist";
import { BulkEditDialog } from "./BulkEditDialog";
import { EditEntryDetails } from "./EditDetailsDialog";
import { videos } from "./useEntryBulkActions";

/**
 * A library grid's dialogs: one tile's Edit details, the selection's Edit, and Save to playlist for
 * one tile or the selection, each over the entries as the grid has them now (one removed meanwhile
 * leaves it). Saving the selection's Edit leaves select mode. A list with no `selection` (the
 * suggestions beside the player) has one video's alone.
 */
export function useGridDialogs(
  entries: readonly LibraryPageEntry[],
  selection?: Selection,
): {
  edit: (entryId: string) => void;
  editPicked: () => void;
  save: (entryIds: string[]) => void;
  dialogs: ReactNode;
} {
  /** The entry whose details are being edited, from its tile's ⋮. */
  const [editing, setEditing] = useState<string | null>(null);
  const [editingPicked, setEditingPicked] = useState(false);
  /** The entries being saved to playlists, from a tile's ⋮ or the selection. */
  const [saving, setSaving] = useState<string[] | null>(null);
  const saved = saving === null ? [] : entries.filter((e) => saving.includes(e.id));
  const picked = selection === undefined ? [] : entries.filter((e) => selection.has(e.id));
  const [first] = saved;
  return {
    edit: setEditing,
    editPicked: () => {
      setEditingPicked(true);
    },
    save: setSaving,
    dialogs: (
      <>
        {editing === null ? null : (
          <EditEntryDetails
            entryId={editing}
            onOpenChange={(open) => {
              if (!open) setEditing(null);
            }}
          />
        )}
        {/* Gone with the last of them, removed meanwhile. */}
        {editingPicked && picked.length > 0 ? (
          <BulkEditDialog
            entries={picked}
            onOpenChange={setEditingPicked}
            onSaved={() => {
              setEditingPicked(false);
              selection?.stop();
            }}
          />
        ) : null}
        {first === undefined ? null : (
          <AddToPlaylist
            entryIds={saved.map((e) => e.id)}
            holding={saved.map((e) => e.playlistIds)}
            title={saved.length === 1 ? first.title : videos(saved.length)}
            open
            onOpenChange={(open) => {
              if (!open) setSaving(null);
            }}
          />
        )}
      </>
    ),
  };
}
