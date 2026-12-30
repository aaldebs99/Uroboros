import type { LibraryItem } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";

import { errorText } from "@/api/client";
import { deleteVersion } from "@/api/library";
import { useConfirm } from "@/components/ui/confirm";
import { notify } from "@/components/ui/sonner";

import { fetchedWhen, versionChanged } from "./VersionTitle";

/**
 * Delete this version, from the watch page's ⋮ menu (docs/library.md "Versions"): on the person's
 * own entry with more than one, it asks first, then removes the version playing, and the newest
 * left plays. `ask` is undefined where there is no other version to fall back on; `dialog` must be
 * rendered once.
 */
export function useVersionDeletion(item: LibraryItem) {
  const confirm = useConfirm();
  const client = useQueryClient();
  const current = item.versions.find((v) => v.current);
  const ask =
    item.versions.length < 2 || current === undefined
      ? undefined
      : () => {
          confirm.ask({
            title: "Delete this version?",
            description: `The copy fetched ${fetchedWhen(current.fetchedAt)} goes, with the clips and copies without sponsors made from it and the links sharing them, and the newest other version plays.`,
            confirmLabel: "Delete",
            destructive: true,
            onConfirm: () => {
              deleteVersion(item.id, current.id)
                .then(() => versionChanged(client, item.id))
                .catch((err: unknown) => {
                  notify.error(errorText(err));
                });
            },
          });
        };
  return { ask, dialog: confirm.dialog };
}
