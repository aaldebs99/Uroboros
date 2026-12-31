import { type LucideIcon, X } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { TOAST_CARD } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";

/** Tall enough to touch on phones. */
export const askButton = "max-md:h-11";

/** A toast that asks: what waits, the ways to answer, and an X that puts it off. */
export function AskCard({
  icon: Glyph,
  title,
  detail,
  note,
  busy,
  dismissLabel,
  onDismiss,
  children,
}: {
  icon: LucideIcon;
  title: string;
  detail?: string;
  /** The small line under it: how large, or why. */
  note: string;
  busy: boolean;
  /** The X's name, which says what it puts off. */
  dismissLabel: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  return (
    <div className={cn(TOAST_CARD, "motion-safe:animate-in motion-safe:fade-in-0")}>
      <Glyph className="mt-0.5 size-4.5 shrink-0 text-warning" aria-hidden />
      <div className="grid min-w-0 flex-1 gap-2.5">
        <div className="grid gap-0.5 pr-7">
          <p className="font-medium break-words">{title}</p>
          {detail === undefined ? null : <p className="line-clamp-2 break-words">{detail}</p>}
          <p className="text-xs text-muted-foreground tabular-nums">{note}</p>
        </div>
        <div className="flex gap-2">{children}</div>
      </div>
      <Button
        variant="ghost"
        size="icon"
        aria-label={dismissLabel}
        disabled={busy}
        className="absolute top-1 right-1 size-9 rounded-full max-md:size-11"
        onClick={onDismiss}
      >
        <X />
      </Button>
    </div>
  );
}
