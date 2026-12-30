import type { Download } from "@uroboros/contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import { HardDriveDownload, X } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";

import { errorText } from "@/api/client";
import {
  cancelDownload,
  confirmDownload,
  dismissSizeToasts,
  useActiveDownloads,
} from "@/api/downloads";
import { Button } from "@/components/ui/button";
import { notify, TOAST_CARD } from "@/components/ui/sonner";
import { formatLimit } from "@/downloads/format";
import { cn } from "@/lib/utils";

import { useAskRoom } from "./askRoom";

/** Tall enough to touch on phones. */
const touch = "max-md:h-11";

/** A toast that asks: what waits, the ways to answer, and an X that puts it off. */
function AskCard({
  title,
  detail,
  size,
  busy,
  dismissLabel,
  onDismiss,
  children,
}: {
  title: string;
  detail?: string;
  size: string;
  busy: boolean;
  /** The X's name, which says what it puts off. */
  dismissLabel: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  return (
    <div className={cn(TOAST_CARD, "motion-safe:animate-in motion-safe:fade-in-0")}>
      <HardDriveDownload className="mt-0.5 size-4.5 shrink-0 text-warning" aria-hidden />
      <div className="grid min-w-0 flex-1 gap-2.5">
        <div className="grid gap-0.5 pr-7">
          <p className="font-medium break-words">{title}</p>
          {detail === undefined ? null : <p className="line-clamp-2 break-words">{detail}</p>}
          <p className="text-xs text-muted-foreground tabular-nums">{size}</p>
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

/** Asks whether a download held for its size goes ahead (docs/downloads.md "Large downloads"). */
function LargeDownload({
  download,
  hold,
  onDismiss,
}: {
  download: Download;
  hold: NonNullable<Download["sizeHold"]>;
  onDismiss: () => void;
}) {
  const client = useQueryClient();
  const name = download.title ?? download.url;
  const answer = useMutation({
    mutationFn: (go: boolean) => (go ? confirmDownload(download.id) : cancelDownload(download.id)),
    onSuccess: (_, go) => {
      if (go) notify.success("Queued to download.");
    },
    onError: (error) => {
      notify.error(errorText(error));
    },
    // Whatever came of it, perhaps an answer given on another device first.
    // Not awaited: the X and a second try don't wait for the list.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["api", "downloads"] });
    },
  });
  const busy = answer.isPending || answer.isSuccess;
  return (
    <AskCard
      title="Large download needs your OK"
      detail={name}
      size={`About ${formatLimit(hold.expectedBytes)}, over the ${formatLimit(hold.limitBytes)} limit.`}
      busy={busy}
      dismissLabel={`Dismiss ${name}`}
      onDismiss={onDismiss}
    >
      <Button
        size="compact"
        className={touch}
        aria-label={`Download ${name}`}
        disabled={busy}
        onClick={() => {
          answer.mutate(true);
        }}
      >
        Download
      </Button>
      <Button
        variant="destructive"
        size="compact"
        className={touch}
        aria-label={`Cancel ${name}`}
        disabled={busy}
        onClick={() => {
          answer.mutate(false);
        }}
      >
        Cancel
      </Button>
    </AskCard>
  );
}

/** Several that wait, in one: Downloads lists them, each with its own way on. */
function ManyLargeDownloads({ holds, onDismiss }: { holds: Download[]; onDismiss: () => void }) {
  const total = holds.reduce((sum, d) => sum + (d.sizeHold?.expectedBytes ?? 0), 0);
  return (
    <AskCard
      title={`${String(holds.length)} large downloads need your OK`}
      size={`About ${formatLimit(total)} in all.`}
      busy={false}
      dismissLabel="Dismiss all"
      onDismiss={onDismiss}
    >
      <Button asChild size="compact" className={touch}>
        <Link to="/downloads">Review</Link>
      </Button>
    </AskCard>
  );
}

/** Keeps `--asks` at the height these take, so the passing toasts come in after them. */
function useOwnRoom() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (box === null) return;
    const root = document.documentElement;
    const measure = () => {
      const rem = parseFloat(getComputedStyle(root).fontSize) || 16;
      root.style.setProperty("--asks", `${String(box.offsetHeight / rem)}rem`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    measure();
    return () => {
      observer.disconnect();
      root.style.removeProperty("--asks");
    };
  }, []);
  return ref;
}

/**
 * What asks the person something, in toasts that stay until they answer or dismiss them
 * (docs/push.md#asking): large downloads, for now. They come from the server's own list of what
 * waits, kept current by the live events, so an answer or an X on one device takes them off all of
 * them, and a reload brings back what is still open. In the toasts' corner, the passing ones after
 * them; under dialogs and the bell's panel, which they would otherwise cover for good, and at the
 * bottom while the mini player has that corner (`--asks-top`, index.css).
 */
export function AskToasts() {
  const client = useQueryClient();
  const room = useAskRoom();
  const onDownloads = useRouterState({ select: (s) => s.location.pathname === "/downloads" });
  const active = useActiveDownloads();
  const box = useOwnRoom();
  // The oldest first, so each keeps its place as others come (the live events put the latest told
  // of first), and nobody's answer lands on another's.
  const holds = (active.data ?? [])
    .filter((d) => d.sizeHold?.toast === true)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const dismiss = (ids: string[]) => {
    dismissSizeToasts(client, ids).catch((error: unknown) => {
      notify.error(errorText(error));
    });
  };
  const folded = holds.length > room;
  // On Downloads each has its row, buttons and all: one that only leads there says nothing new.
  const shown = holds.length > 0 && !(folded && onDownloads);
  return (
    <div
      ref={box}
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-[calc(3.625rem+var(--mini-bar)+env(safe-area-inset-bottom)+0.75rem)] left-4 z-40 md:top-(--asks-top) md:right-18 md:bottom-(--asks-bottom) md:left-auto"
    >
      {shown ? (
        <ul aria-label="Waiting for your answer" className="grid justify-items-end">
          {folded ? (
            <li className="pointer-events-auto max-md:pt-3 md:pb-3">
              <ManyLargeDownloads
                holds={holds}
                onDismiss={() => {
                  dismiss(holds.map((d) => d.id));
                }}
              />
            </li>
          ) : (
            holds.map((d) =>
              d.sizeHold === null ? null : (
                <li key={d.id} className="pointer-events-auto max-md:pt-3 md:pb-3">
                  <LargeDownload
                    download={d}
                    hold={d.sizeHold}
                    onDismiss={() => {
                      dismiss([d.id]);
                    }}
                  />
                </li>
              ),
            )
          )}
        </ul>
      ) : null}
    </div>
  );
}
