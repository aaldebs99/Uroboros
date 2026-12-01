import type { LibraryEntry } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { errorText } from "@/api/client";
import { useLibraryPages, useRemoveEntry, type LibraryFilters } from "@/api/library";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { TileSkeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/sonner";

import { AddToPlaylist } from "./AddToPlaylist";
import { EditEntryDetails } from "./EditDetailsDialog";
import { removeDescription } from "./removeText";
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
 * first in the grid, and stays above `empty` when nothing matches.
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
  const [saving, setSaving] = useState<LibraryEntry | null>(null);
  /** The entry whose details are being edited, from its tile's ⋮. */
  const [editing, setEditing] = useState<string | null>(null);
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
  const entries = pages.data.pages.flatMap((p) => p.entries);
  if (entries.length === 0) {
    return (
      <>
        {lead.length === 0 ? null : <ul className={tileGrid}>{lead}</ul>}
        {empty}
      </>
    );
  }
  return (
    <>
      <ul className={tileGrid}>
        {lead}
        {entries.map((e) => (
          <EntryTile
            key={e.id}
            entry={e}
            onRemove={() => {
              onRemove(e);
            }}
            onSaveToPlaylist={() => {
              setSaving(e);
            }}
            onEdit={() => {
              setEditing(e.id);
            }}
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
      {editing === null ? null : (
        <EditEntryDetails
          entryId={editing}
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
        />
      )}
      {saving === null ? null : (
        <AddToPlaylist
          entryId={saving.id}
          title={saving.title}
          open
          onOpenChange={(open) => {
            if (!open) setSaving(null);
          }}
        />
      )}
    </>
  );
}
