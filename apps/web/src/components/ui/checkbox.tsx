import { Check, Minus } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * A native checkbox drawn at 1.125rem; the check glows when ticked. `indeterminate` draws a dash
 * instead (some of several picked items have it: "Mixed"), until the next click ticks it.
 */
function Checkbox({
  className,
  indeterminate = false,
  onChange,
  ...props
}: Omit<React.ComponentProps<"input">, "type"> & { indeterminate?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(indeterminate);
  // The DOM's alone: no attribute says it.
  useLayoutEffect(() => {
    latest.current = indeterminate;
    if (input.current !== null) input.current.indeterminate = indeterminate;
  });
  // A click clears it in the DOM; once React has settled, it is what the props say again (still
  // dashed when the click changed nothing, as a failed or pending change hasn't).
  const changed = (event: React.ChangeEvent<HTMLInputElement>) => {
    onChange?.(event);
    queueMicrotask(() => {
      if (input.current !== null) input.current.indeterminate = latest.current;
    });
  };
  return (
    <span className={cn("relative inline-grid size-4.5 shrink-0 place-items-center", className)}>
      <input
        ref={input}
        type="checkbox"
        data-slot="checkbox"
        className="peer size-4.5 cursor-pointer appearance-none rounded-[0.3125rem] border-[0.09375rem] border-muted-foreground outline-none checked:border-primary checked:bg-primary checked:shadow-[0_0_0.625rem] checked:shadow-primary/45 indeterminate:border-primary indeterminate:bg-primary focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 disabled:opacity-45"
        {...props}
        onChange={changed}
      />
      <Check
        className="pointer-events-none absolute size-3.5 text-primary-foreground opacity-0 peer-checked:opacity-100 peer-indeterminate:opacity-0"
        strokeWidth={3}
        aria-hidden
      />
      <Minus
        className="pointer-events-none absolute size-3.5 text-primary-foreground opacity-0 peer-indeterminate:opacity-100"
        strokeWidth={3}
        aria-hidden
      />
    </span>
  );
}

export { Checkbox };
