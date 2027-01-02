import type { Download } from "@uroboros/contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import { HardDriveDownload } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import { errorText } from "@/api/client";
import {
  cancelDownload,
  confirmDownload,
  dismissSizeToasts,
  useActiveDownloads,
} from "@/api/downloads";
import { useCookieOffers } from "@/api/siteCookies";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/sonner";
import { formatLimit } from "@/downloads/format";
import { useAskForCookies } from "@/downloads/TryWithCookies";

import { AskCard, askButton } from "./AskCard";
import { useAskRoom } from "./askRoom";
import { CookiesAsk } from "./CookiesAsk";
import { SmartSearchAsk, useSmartSearchAsk } from "./SmartSearchAsk";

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
      icon={HardDriveDownload}
      title="Large download needs your OK"
      detail={name}
      note={`About ${formatLimit(hold.expectedBytes)}, over the ${formatLimit(hold.limitBytes)} limit.`}
      busy={busy}
      dismissLabel={`Dismiss ${name}`}
      onDismiss={onDismiss}
    >
      <Button
        size="compact"
        className={askButton}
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
        className={askButton}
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
      icon={HardDriveDownload}
      title={`${String(holds.length)} large downloads need your OK`}
      note={`About ${formatLimit(total)} in all.`}
      busy={false}
      dismissLabel="Dismiss all"
      onDismiss={onDismiss}
    >
      <Button asChild size="compact" className={askButton}>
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
 * What is asked at once, of what waits: large downloads first, in one card when they don't fit
 * (`folded`), then, while there is room, the cookies, then smart search, which an admin can see to
 * any time. A phone asks one thing at a time.
 */
function whatFits(
  room: number,
  waits: { holds: number; onDownloads: boolean; cookies: boolean; smart: boolean },
) {
  const folded = waits.holds > room;
  // On Downloads each has its row, buttons and all: one that only leads there says nothing new.
  const large = waits.holds > 0 && !(folded && waits.onDownloads);
  const taken = large ? (folded ? 1 : waits.holds) : 0;
  const cookies = waits.cookies && taken < room;
  const smart = waits.smart && taken + (cookies ? 1 : 0) < room;
  return { large, folded, cookies, smart };
}

/**
 * What asks the person something, in toasts that stay until they answer or dismiss them
 * (docs/push.md#asking): large downloads, then whether to try a failed one with their cookies, then,
 * for admins, smart search that can't run. The first two come from the server's own lists of what
 * waits, kept current by the live events, so an answer or an X on one device takes them off all of
 * them, and a reload brings back what is still open; smart search's X counts in this browser alone.
 * In the toasts' corner, the passing ones after them; under dialogs and the bell's panel, which they
 * would otherwise cover for good, and at the bottom while the mini player has that corner
 * (`--asks-top`, index.css).
 */
export function AskToasts() {
  const client = useQueryClient();
  const room = useAskRoom();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const onDownloads = path === "/downloads";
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
  const [offer, ...later] = useCookieOffers().data ?? [];
  const using = useAskForCookies();
  const smartSearch = useSmartSearchAsk();
  const { large, folded, cookies, smart } = whatFits(room, {
    holds: holds.length,
    onDownloads,
    cookies: offer !== undefined,
    // Admin › Health says it itself, with what to run.
    smart: smartSearch.shown && path !== "/admin/health",
  });
  return (
    <div
      ref={box}
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-[calc(3.625rem+var(--mini-bar)+env(safe-area-inset-bottom)+0.75rem)] left-4 z-40 md:top-(--asks-top) md:right-18 md:bottom-(--asks-bottom) md:left-auto"
    >
      {large || cookies || smart ? (
        <ul aria-label="Waiting for your answer" className="grid justify-items-end">
          {!large ? null : folded ? (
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
          {cookies && offer !== undefined ? (
            <li className="pointer-events-auto max-md:pt-3 md:pb-3">
              <CookiesAsk offers={[offer, ...later]} busy={using.busy} onUse={using.ask} />
            </li>
          ) : null}
          {smart ? (
            <li className="pointer-events-auto max-md:pt-3 md:pb-3">
              <SmartSearchAsk onDismiss={smartSearch.dismiss} />
            </li>
          ) : null}
        </ul>
      ) : null}
      {using.dialog}
    </div>
  );
}
