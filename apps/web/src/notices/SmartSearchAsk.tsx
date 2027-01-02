import { ScanSearch } from "lucide-react";
import { useEffect, useState } from "react";

import { useMe } from "@/api/auth";
import { useSmartSearchStatus } from "@/api/health";
import { Button } from "@/components/ui/button";
import { docsUrl } from "@/lib/docs";

import { AskCard, askButton } from "./AskCard";

/** Set once an admin puts the toast off in this browser; gone once smart search can run again. */
const DISMISSED_KEY = "uroboros-smart-search-dismissed";

const readDismissed = (): boolean => {
  try {
    return localStorage.getItem(DISMISSED_KEY) !== null;
  } catch {
    return false;
  }
};
function writeDismissed(on: boolean): void {
  try {
    if (on) localStorage.setItem(DISMISSED_KEY, "1");
    else localStorage.removeItem(DISMISSED_KEY);
  } catch {
    // Storage is off: it shows again on the next visit.
  }
}

/** Whether an admin is to be told that smart search is on but lacks its extension, and how to put it off. */
export function useSmartSearchAsk(): { shown: boolean; dismiss: () => void } {
  const admin = useMe().data?.role === "admin";
  const state = useSmartSearchStatus({ enabled: admin, progress: false }).data?.state;
  const [dismissed, setDismissed] = useState(readDismissed);
  const fine = state !== undefined && state !== "no_extension";
  // It runs: the next time it can't is news, in a tab left open too.
  if (fine && dismissed) setDismissed(false);
  useEffect(() => {
    if (fine) writeDismissed(false);
  }, [fine]);
  return {
    shown: admin && state === "no_extension" && !dismissed,
    dismiss: () => {
      writeDismissed(true);
      setDismissed(true);
    },
  };
}

/** Smart search is turned on and can't run (docs/smart-search.md "The extension"). */
export function SmartSearchAsk({ onDismiss }: { onDismiss: () => void }) {
  return (
    <AskCard
      icon={ScanSearch}
      title="Smart search can't run yet"
      note="Uroboros's database needs the vector extension, 0.7.0 or newer. Searches go by words alone."
      busy={false}
      dismissLabel="Dismiss smart search's notice"
      onDismiss={onDismiss}
    >
      <Button asChild variant="secondary" size="compact" className={askButton}>
        <a href={docsUrl("smart-search.md#the-extension")} target="_blank" rel="noreferrer">
          How to fix it
        </a>
      </Button>
    </AskCard>
  );
}
