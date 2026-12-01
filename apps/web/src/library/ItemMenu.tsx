import type { LibraryItem } from "@uroboros/contract";
import { MoreVertical } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ResponsiveMenu } from "@/components/ui/responsive-menu";
import { Tooltip } from "@/components/ui/tooltip";

import { useEntryActions } from "./entryMenu";

/**
 * The watch page's ⋮ menu (docs/library.md): the rows every video's ⋮ has (`useEntryActions`),
 * Mark as unwatched taking the open player back to the start (`onStartOver`), Edit details on a
 * video of the person's own (`onEdit`, docs/library.md#your-own-details), and Remove on the
 * person's own entry (`onRemove`, which asks first).
 */
export function ItemMenu({
  item,
  onStartOver,
  onEdit,
  onRemove,
}: {
  item: LibraryItem;
  /** Mark as unwatched: the open player goes back to the start. */
  onStartOver?: (() => void) | undefined;
  /** Edit details: opens its dialog; none where the person may not edit them. */
  onEdit?: (() => void) | undefined;
  /** Remove: asks, then removes the entry; none on a video shared with the person. */
  onRemove?: (() => void) | undefined;
}) {
  const actions = useEntryActions(item, { onStartOver, onEdit, onRemove });
  return (
    <ResponsiveMenu
      title="More actions"
      actions={actions}
      trigger={
        <Tooltip label="More actions">
          <Button variant="icon" size="icon" aria-label="More actions">
            <MoreVertical aria-hidden />
          </Button>
        </Tooltip>
      }
    />
  );
}
