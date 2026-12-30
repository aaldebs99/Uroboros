import { cookiesMayHelp, type DownloadRequest } from "@uroboros/contract";
import { Loader, X } from "lucide-react";

import { ApiError, errorText } from "@/api/client";
import { useRequest } from "@/api/downloads";
import { RequestBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";

import { failureText, rateLimitWait } from "./errorText";
import { LoginHint } from "./LoginHint";
import { Picker } from "./Picker";
import { TryWithCookies } from "./TryWithCookies";
import { YtDlpDetails } from "./YtDlpDetails";

/** Still being looked at, or waiting out its site's rate limit to be. */
function Looking({ data }: { data: DownloadRequest | undefined }) {
  const waiting = data?.errorKind === "rate_limited" && data.retryAt !== null ? data.retryAt : null;
  return (
    <div className="grid gap-1">
      <p className="flex items-center gap-2 text-muted-foreground">
        <Loader className="size-4 animate-spin" aria-hidden /> Looking at the link…
      </p>
      {waiting === null ? null : (
        <>
          <p className="text-sm text-muted-foreground">{rateLimitWait(waiting)}</p>
          <TryWithCookies kind="request" id={data?.id ?? ""} site={data?.site ?? null} />
        </>
      )}
    </div>
  );
}

/** Why the link failed, and the ways on. */
function Failed({ data }: { data: DownloadRequest }) {
  return (
    <div className="grid gap-1">
      <p className="text-destructive">{failureText(data.errorKind)}</p>
      <LoginHint kind={data.errorKind} />
      {cookiesMayHelp(data.errorKind ?? "unknown") ? (
        <TryWithCookies kind="request" id={data.id} site={data.site} />
      ) : null}
      <YtDlpDetails lines={data.stderrTail} />
    </div>
  );
}

function PanelBody({
  req,
  data,
}: {
  req: ReturnType<typeof useRequest>;
  data: DownloadRequest | undefined;
}) {
  if (req.isError) {
    // A preview waits a day for its pick, then goes (docs/downloads.md).
    const gone = req.error instanceof ApiError && req.error.status === 404;
    return (
      <p className="text-destructive">
        {gone ? "This preview expired. A preview waits a day for a pick." : errorText(req.error)}
      </p>
    );
  }
  if (data === undefined || data.state === "probing") return <Looking data={data} />;
  if (data.state === "waiting") {
    return (
      <p className="text-sm text-muted-foreground">
        This broadcast can't be saved from its start: its site keeps no copy of it yet. Its VOD
        downloads once it ends.
      </p>
    );
  }
  if (data.state === "failed") return <Failed data={data} />;
  return null;
}

/** A pasted link: probing, then the preview of a playlist or channel, or why it failed. */
export function RequestPanel({ id, onDone }: { id: string; onDone: () => void }) {
  const req = useRequest(id);
  const data = req.data;
  if (data?.state === "queued") return null;
  return (
    <div className="grid gap-3 rounded-2xl bg-card p-4 shadow-card">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 truncate text-base font-bold">
          {data?.title ?? data?.url ?? (req.isError ? "Preview" : "Looking at the link")}
        </p>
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
