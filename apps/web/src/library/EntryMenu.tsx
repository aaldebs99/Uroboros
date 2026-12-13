import type { LibraryPageEntry } from "@uroboros/contract";
import { Download, ListPlus, MoreVertical } from "lucide-react";

import { entrySaveLink } from "@/api/library";
import { Button } from "@/components/ui/button";
import { type MenuAction, ResponsiveMenu } from "@/components/ui/responsive-menu";
import { cn } from "@/lib/utils";

import { useEntryActions } from "./entryMenu";
import { saveAction } from "./saveInWindow";

/**
 * A library video's ⋮, on its tile and on its row in the suggestions beside the player: Save and
 * Save to playlist, then every row the watch page's ⋮ has (`useEntryActions`). It is the person's
 * own entry, so Edit details and Remove too. `className` places its ghost icon button.
 */
export function EntryMenu({
  entry,
  onRemove,
  onEdit,
  onSaveToPlaylist,
  className,
}: {
  entry: LibraryPageEntry;
  onRemove: () => void;
  onEdit: () => void;
  onSaveToPlaylist: () => void;
  className?: string;
}) {
  const [first, ...rest] = useEntryActions({ ...entry, sharedBy: null }, { onEdit, onRemove });
  const actions: MenuAction[] = [
    saveAction("Save", Download, `/api/library/${entry.id}/file`, (token) =>
      entrySaveLink(entry.id, token),
    ),
    { label: "Save to playlist", icon: ListPlus, onSelect: onSaveToPlaylist },
    ...(first === undefined ? [] : [{ ...first, separated: true }]),
    ...rest,
  ];
  return (
    <ResponsiveMenu
      title={`Actions for ${entry.title}`}
      actions={actions}
      trigger={
        <Button
          variant="ghost"
          size="icon"
          className={cn("shrink-0", className)}
          aria-label={`Actions for ${entry.title}`}
        >
          <MoreVertical className="size-5" />
        </Button>
      }
    />
  );
}
