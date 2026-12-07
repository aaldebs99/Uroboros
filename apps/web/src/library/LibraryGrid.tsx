import type { LibraryEntry } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode } from "react";

import { errorText } from "@/api/client";
import { useLibraryPages, useRemoveEntry, type LibraryFilters } from "@/api/library";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { SelectionBar } from "@/components/ui/selection-bar";
import { TileSkeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/sonner";
import { useSelection } from "@/lib/useSelection";

import { removeDescription } from "./removeText";
import { useEntryBulkActions } from "./useEntryBulkActions";
import { useGridDialogs } from "./useGridDialogs";
import { EntryTile, tileGrid } from "./VideoTile";

/** Loads the next page when the sentinel scrolls into view (where IntersectionObserver exists). */
function useLoadMore(onVisible: () => void, enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!enabled || node === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((items) => {
      if (items.some((i) => i.isIntersecting)) onVisible();
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [enabled, onVisible]);
  return ref;
}

/**
 * The library's tiles for `filters`, paged; `empty` shows when nothing matches. Until `enabled`,
 * it asks for nothing and shows its placeholders. `lead` (tiles: saved channels live now) comes
 * first in the grid, and stays above `empty` when nothing matches. With two or more videos, Select
 * picks some to edit, save to playlists, mark watched or remove at once
 * (docs/library.md#editing-several-at-once); the live tiles step aside meanwhile.
 */
export function LibraryGrid({
  filters,
  empty,
  enabled = true,
  lead = [],
}: {
  filters: LibraryFilters;
  empty: ReactNode;
  enabled?: boolean;
  lead?: readonly ReactNode[];
}) {
  const pages = useLibraryPages(filters, enabled);
  const client = useQueryClient();
  const remove = useRemoveEntry();
  const confirm = useConfirm();
  const entries = pages.data?.pages.flatMap((p) => p.entries) ?? [];
  const selection = useSelection(entries.map((e) => e.id));
  const dialogs = useGridDialogs(entries, selection);
  const bulk = useEntryBulkActions(selection, entries, {
    onEdit: dialogs.editPicked,
    onSaveToPlaylist: () => {
      dialogs.save(selection.ids);
    },
  });
  const more = () => {
    if (pages.hasNextPage && !pages.isFetchingNextPage) void pages.fetchNextPage();
  };
  const sentinel = useLoadMore(more, pages.hasNextPage);
  const onRemove = (entry: LibraryEntry) => {
    confirm.ask({
      title: `Remove "${entry.title}"?`,
      description: removeDescription(entry.origin),
      confirmLabel: "Remove",
      destructive: true,
      onConfirm: () => {
        remove.mutate(entry.id, {
          onSuccess: () => {
            void client.invalidateQueries({ queryKey: ["api", "library"] });
          },
          onError: (err) => {
            notify.error(errorText(err));
          },
        });
      },
    });
  };
  if (pages.isError) return <p className="text-destructive">{errorText(pages.error)}</p>;
  if (pages.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading your library" className={tileGrid}>
        {Array.from({ length: 8 }, (_, i) => (
          <TileSkeleton key={i} />
        ))}
      </div>
    );
  }
  if (entries.length === 0) {
    return (
      <>
        {lead.length === 0 ? null : <ul className={tileGrid}>{lead}</ul>}
        {empty}
      </>
    );
  }
  const selecting = selection.active;
  return (
    <>
      {/* Kept while selecting, so a grid that drops to one still has the way out. */}
      {entries.length > 1 || selecting ? (
        <SelectionBar
          selection={selection}
          noun={["video", "videos"]}
          more={pages.hasNextPage}
          actions={bulk.actions}
        />
      ) : null}
      <ul className={tileGrid}>
        {selecting ? null : lead}
        {entries.map((e) => (
          <EntryTile
            key={e.id}
            entry={e}
            onRemove={() => {
              onRemove(e);
            }}
            onSaveToPlaylist={() => {
              dialogs.save([e.id]);
            }}
            onEdit={() => {
              dialogs.edit(e.id);
            }}
            select={
              selecting
                ? {
                    checked: selection.has(e.id),
                    onChange: (on) => {
                      selection.toggle(e.id, on);
                    },
                  }
                : undefined
            }
          />
        ))}
      </ul>
      {pages.hasNextPage ? (
        <div ref={sentinel} className="flex justify-center">
          <Button variant="secondary" disabled={pages.isFetchingNextPage} onClick={more}>
            Show more
          </Button>
        </div>
      ) : null}
      {confirm.dialog}
      {bulk.dialog}
      {dialogs.dialogs}
    </>
  );
}
