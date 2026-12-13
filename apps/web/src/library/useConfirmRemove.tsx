import type { LibraryEntry } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { errorText } from "@/api/client";
import { useRemoveEntry } from "@/api/library";
import { useConfirm } from "@/components/ui/confirm";
import { notify } from "@/components/ui/sonner";

import { removeDescription } from "./removeText";

/**
 * A video's Remove from its ⋮, on a library tile or a suggestion: asks first, saying what removing
 * it does (`removeDescription`), then removes the person's entry and fetches every library listing
 * again; a failure is a toast. `dialog` is the confirmation, to render beside the list.
 */
export function useConfirmRemove(): { ask: (entry: LibraryEntry) => void; dialog: ReactNode } {
  const client = useQueryClient();
  const remove = useRemoveEntry();
  const confirm = useConfirm();
  return {
    ask: (entry) => {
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
    },
    dialog: confirm.dialog,
  };
}
