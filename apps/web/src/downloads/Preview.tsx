import type { DownloadRequest } from "@uroboros/contract";
import { X } from "lucide-react";

import { ApiError, errorText } from "@/api/client";
import { useRequest } from "@/api/downloads";
import { RequestBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";

import { FailedLink, LookingAtLink } from "./LinkState";
import { OpenSource } from "./OpenSource";
import { Picker } from "./Picker";

function PanelBody({
  req,
  data,
}: {
  req: ReturnType<typeof useRequest>;
  data: DownloadRequest | undefined;
}) {
  if (req.isError) {
    const gone = req.error instanceof ApiError && req.error.status === 404;
    // A failed link goes when it is removed, here or on another device.
    if (gone && data?.state === "failed") {
      return <p className="text-sm text-muted-foreground">This link was removed.</p>;
    }
    // A preview waits a day for its pick, then goes (docs/downloads.md).
    return (
      <p className="text-destructive">
        {gone ? "This preview expired. A preview waits a day for a pick." : errorText(req.error)}
      </p>
    );
  }
  if (data === undefined || data.state === "probing") return <LookingAtLink link={data} />;
  if (data.state === "waiting") {
    return (
      <p className="text-sm text-muted-foreground">
        This broadcast can't be saved from its start: its site keeps no copy of it yet. Its VOD
        downloads once it ends.
      </p>
    );
  }
  if (data.state === "failed") return <FailedLink link={data} />;
  return null;
}

/** A pasted link: probing, then the preview of a playlist or channel, or why it failed. */
export function RequestPanel({ id, onDone }: { id: string; onDone: () => void }) {
  const req = useRequest(id);
  const data = req.data;
  if (data?.state === "queued") return null;
  return (
    // grid-cols-1 (a minmax(0, 1fr) column): a long title truncates rather than widen a phone's page.
    <div className="grid grid-cols-1 gap-3 rounded-2xl bg-card p-4 shadow-card">
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <p className="truncate text-base font-bold">
            {data?.title ?? data?.url ?? (req.isError ? "Preview" : "Looking at the link")}
          </p>
          {data === undefined ? null : <OpenSource url={data.url} name={data.title ?? data.url} />}
        </div>
        {data === undefined ? null : <RequestBadge state={data.state} />}
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onDone}>
          <X className="size-5" aria-hidden />
        </Button>
      </div>
      {data?.state === "choosing" ? (
        <Picker req={data} onDone={onDone} />
      ) : (
        <PanelBody req={req} data={data} />
      )}
    </div>
  );
}
