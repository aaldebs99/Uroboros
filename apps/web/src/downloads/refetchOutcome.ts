import type { DownloadEvent } from "@uroboros/contract";

import { errorText } from "@/api/client";
import { refetchEntry } from "@/api/library";
import { notify } from "@/components/ui/sonner";

type RefetchEvent = Extract<DownloadEvent, { type: "refetch" }>;

/**
 * What a person hears of their Refetch (docs/library.md "Versions"): the new version is being
 * fetched; the site still has the same file, so nothing was, with Fetch anyway; or why asking failed.
 */
export function refetchOutcome(event: RefetchEvent): void {
  switch (event.outcome) {
    case "queued":
      notify.info("Fetching a new version", {
        detail: "It plays here once it's downloaded; the one before stays a version.",
      });
      return;
    case "same":
      notify.info("Nothing new to fetch", {
        detail: "The site still has the same file as the version playing.",
        action: {
          label: "Fetch anyway",
          onClick: () => {
            refetchEntry(event.entryId, true).catch((err: unknown) => {
              notify.error(errorText(err));
            });
          },
        },
      });
      return;
    case "failed":
      notify.error("Couldn't refetch it", { detail: event.error ?? "Asking the site failed." });
      return;
  }
}
