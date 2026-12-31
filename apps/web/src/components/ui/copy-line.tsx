import { Copy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/sonner";

/** Rejects where the browser refuses, or has no clipboard to give (an address without https). */
async function copy(value: string): Promise<void> {
  await navigator.clipboard.writeText(value);
  notify.success("Copied.");
}

/** One value to copy, shown whole (it wraps rather than widen the page). */
export function CopyLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start gap-2">
      <code className="min-w-0 flex-1 font-mono text-xs break-all">{value}</code>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Copy ${label}`}
        onClick={() => {
          copy(value).catch(() => {
            notify.error("Could not copy it; select it and copy it by hand.");
          });
        }}
      >
        <Copy aria-hidden />
      </Button>
    </div>
  );
}
