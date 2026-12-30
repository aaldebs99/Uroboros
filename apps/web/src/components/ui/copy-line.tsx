import { Copy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/sonner";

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
          void navigator.clipboard.writeText(value).then(() => {
            notify.success("Copied.");
          });
        }}
      >
        <Copy aria-hidden />
      </Button>
    </div>
  );
}
