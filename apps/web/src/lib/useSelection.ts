import { useState } from "react";

/**
 * A list's select mode (docs/automation.md#editing-several-at-once): which of its items are picked
 * for an action on them all. Picks follow the list, so an item that leaves it leaves the selection.
 */
export interface Selection {
  /** Select mode is on: the rows show checkboxes. */
  active: boolean;
  start: () => void;
  /** Leaves select mode, forgetting the picks. */
  stop: () => void;
  /** The picked ids, in the list's order. */
  ids: string[];
  count: number;
  total: number;
  allSelected: boolean;
  has: (id: string) => boolean;
  toggle: (id: string, on: boolean) => void;
  selectAll: () => void;
  selectNone: () => void;
}

export function useSelection(allIds: readonly string[]): Selection {
  const [active, setActive] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const ids = allIds.filter((id) => picked.has(id));
  const shown = new Set(ids);
  return {
    active,
    start: () => {
      setActive(true);
    },
    stop: () => {
      setActive(false);
      setPicked(new Set());
    },
    ids,
    count: ids.length,
    total: allIds.length,
    allSelected: allIds.length > 0 && ids.length === allIds.length,
    has: (id) => shown.has(id),
    toggle: (id, on) => {
      setPicked((prev) => {
        const next = new Set(prev);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      });
    },
    selectAll: () => {
      setPicked(new Set(allIds));
    },
    selectNone: () => {
      setPicked(new Set());
    },
  };
}
