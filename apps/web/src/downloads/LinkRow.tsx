import type { DownloadRequest } from "@uroboros/contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Film, X } from "lucide-react";

import { errorText } from "@/api/client";
import { discardRequest, downloadKeys } from "@/api/downloads";
import { RequestBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/sonner";

import { FailedLink, LookingAtLink } from "./LinkState";
import { OpenSource } from "./OpenSource";

/**
 * A pasted link that never became a download, in the queue beside those that did (`QueueRow`'s
 * look): why it failed or what it waits for, and the ways on. A failed one can be removed.
 */
export function LinkRow({ link }: { link: DownloadRequest }) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => discardRequest(link.id),
    onError: (error) => {
      notify.error(errorText(error));
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: downloadKeys.links });
    },
  });
  const name = link.title ?? link.url;
  const failed = link.state === "failed";
  return (
    <li className="flex gap-3 border-t border-border py-3.5 first:border-t-0 md:gap-4">
      <span className="grid aspect-video w-24 shrink-0 place-items-center self-start rounded-[0.5rem] bg-raised md:w-30">
        <Film className="size-5 text-muted-foreground" aria-hidden />
      </span>
      <div className="grid min-w-0 flex-1 grid-cols-1 content-start gap-1.5">
        {/* A bare link differs from the next at its end: two lines keep that in sight on a phone. */}
        <p className="line-clamp-2 font-medium break-all">{name}</p>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <RequestBadge state={link.state} />
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate">{link.site}</span>
            <OpenSource url={link.url} name={name} />
          </span>
        </div>
        {failed ? <FailedLink link={link} /> : <LookingAtLink link={link} />}
      </div>
      {failed ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Remove ${name}`}
          disabled={remove.isPending}
          onClick={() => {
            remove.mutate();
          }}
        >
          <X className="size-5" />
        </Button>
      ) : null}
    </li>
  );
}
