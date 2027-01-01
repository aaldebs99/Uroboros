import type { DownloadRequest } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { Radio } from "lucide-react";
import { useState } from "react";

import { errorText } from "@/api/client";
import { discardRequest, downloadKeys, useWaitingBroadcasts } from "@/api/downloads";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/sonner";

import { TextThenSource } from "./OpenSource";

/**
 * The Downloads page's live links that can't be saved from their start (their site keeps no VOD
 * or rewind of them yet), waiting for their broadcasts to end to download the VOD
 * (docs/downloads.md "Live links"). Discard stops waiting.
 */
export function BroadcastsSection() {
  const client = useQueryClient();
  const waiting = useWaitingBroadcasts();
  const [busy, setBusy] = useState<string | null>(null);
  const discard = async (r: DownloadRequest) => {
    setBusy(r.id);
    try {
      await discardRequest(r.id);
      void client.invalidateQueries({ queryKey: downloadKeys.broadcasts });
    } catch (err) {
      notify.error(errorText(err));
    } finally {
      setBusy(null);
    }
  };
  const list = waiting.data ?? [];
  if (list.length === 0) return null;
  return (
    <section aria-labelledby="broadcasts-heading" className="grid gap-1">
      <h2 id="broadcasts-heading" className="text-base font-bold">
        Waiting for broadcasts to end
      </h2>
      <ul className="grid">
        {list.map((r) => {
          const title = r.title ?? r.url;
          return (
            <li
              key={r.id}
              className="flex items-center gap-3 border-t border-border py-3.5 first:border-t-0 md:gap-4"
            >
              {/* Decoration only: on phones the title and Discard need the width. */}
              <span className="hidden aspect-video w-30 shrink-0 place-items-center rounded-[0.5rem] bg-raised md:grid">
                <Radio className="size-5 text-muted-foreground" aria-hidden />
              </span>
              <div className="grid min-w-0 flex-1 grid-cols-1 content-start gap-1.5">
                <p className="truncate font-medium">{title}</p>
                <p className="text-xs text-muted-foreground">
                  <TextThenSource
                    text="Its site keeps no copy from the start yet. Its VOD downloads once it ends."
                    url={r.url}
                    name={title}
                  />
                </p>
              </div>
              <Button
                variant="destructive"
                size="compact"
                aria-label={`Stop waiting for ${title}`}
                disabled={busy === r.id}
                onClick={() => void discard(r)}
              >
                Discard
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
