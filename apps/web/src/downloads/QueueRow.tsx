import { cookiesMayHelp, type Download, type DownloadProgress } from "@uroboros/contract";
import { Film, RotateCcw, Square, X } from "lucide-react";

import { DownloadBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { ProgressBar } from "@/components/ui/progress-bar";
import { cn } from "@/lib/utils";

import { failureText, rateLimitWait } from "./errorText";
import { LoginHint } from "./LoginHint";
import { OpenSource } from "./OpenSource";
import { CookiesFailed, TryWithCookies } from "./TryWithCookies";
import { YtDlpDetails } from "./YtDlpDetails";
import { formatLimit, progressDetail } from "./format";

/**
 * The badge, where it comes from with the way there, and, only with a real fraction, the percentage
 * and the glowing bar. What a running one's progress says takes the source's place, and beside a
 * percentage a phone has no room for either.
 */
function StateLine({
  download,
  progress,
  source,
  note,
}: {
  download: Download;
  progress: DownloadProgress | null;
  source: string;
  /** Whose cookies it has or had. */
  note: string | null;
}) {
  const running = download.state === "running" ? progress : null;
  const percent = running?.percent == null ? null : Math.round(running.percent);
  const detail = progressDetail(running);
  return (
    <div className="grid grid-cols-1 gap-1.5">
      {/* On a phone, what doesn't fit beside the badge goes under it. */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <DownloadBadge
          state={download.state}
          progress={running}
          held={download.sizeHold !== null}
          ending={download.endWaitSince !== null}
        />
        <span className="flex min-w-0 grow items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          {/* Short of room, the note is cut first. */}
          <span className="flex max-w-full shrink-0 items-center gap-1.5">
            {detail === "" ? <span className="truncate">{source}</span> : null}
            <OpenSource url={download.url} name={download.title ?? download.url} />
          </span>
          {detail === "" ? null : (
            <span className={cn("truncate", percent !== null && "max-md:hidden")}>{detail}</span>
          )}
          {detail === "" && note !== null ? <span className="truncate">· {note}</span> : null}
        </span>
        {percent === null ? null : (
          <span className="text-sm font-medium tabular-nums">{percent}%</span>
        )}
      </div>
      {percent === null ? null : (
        <ProgressBar label={`${download.title ?? download.url} progress`} percent={percent} />
      )}
    </div>
  );
}

function Failure({ download, mine }: { download: Download; mine: boolean }) {
  // Said of the account whose cookies it had, which is not that of an admin looking on.
  const theirs = !mine && download.errorKind === "rate_limited";
  return (
    <div className="grid gap-1">
      <p className="text-destructive">
        {theirs ? "The site is limiting their account too." : failureText(download.errorKind)}
      </p>
      {mine && download.withCookies ? (
        <CookiesFailed kind={download.errorKind} site={download.site} lines={download.stderrTail} />
      ) : null}
      <LoginHint kind={download.errorKind} />
      {mine && cookiesMayHelp(download.errorKind ?? "unknown") ? (
        <TryWithCookies
          kind="download"
          id={download.id}
          name={download.title ?? download.url}
          site={download.site}
        />
      ) : null}
      <YtDlpDetails lines={download.stderrTail} />
    </div>
  );
}

/** Held for its owner's OK (docs/downloads.md "Large downloads"): how large, and the way on. */
function SizeHold({
  hold,
  onConfirm,
}: {
  hold: NonNullable<Download["sizeHold"]>;
  onConfirm: () => void;
}) {
  return (
    <div className="grid justify-items-start gap-2">
      <p className="text-sm text-muted-foreground">
        About {formatLimit(hold.expectedBytes)}, over the {formatLimit(hold.limitBytes)} limit.
      </p>
      <Button variant="secondary" onClick={onConfirm}>
        Download anyway
      </Button>
    </div>
  );
}

/** What a download's state says beyond its line: why it failed, or what it waits for. */
function Notes({
  download,
  mine,
  onConfirm,
}: {
  download: Download;
  mine: boolean;
  onConfirm: () => void;
}) {
  const queued = download.state === "queued";
  const active = queued || download.state === "running";
  return (
    <>
      {download.state === "failed" ? <Failure download={download} mine={mine} /> : null}
      {queued && download.sizeHold !== null ? (
        <SizeHold hold={download.sizeHold} onConfirm={onConfirm} />
      ) : null}
      {active && download.errorKind === "rate_limited" && download.retryAt !== null ? (
        <div className="grid gap-1">
          <p className="text-sm text-muted-foreground">{rateLimitWait(download.retryAt)}</p>
          {queued && mine ? (
            <TryWithCookies
              kind="download"
              id={download.id}
              name={download.title ?? download.url}
              site={download.site}
            />
          ) : null}
        </div>
      ) : null}
      {queued && download.endWaitSince !== null ? (
        <p className="text-sm text-muted-foreground">
          The recording stopped. It downloads from the VOD once the broadcast ends.
        </p>
      ) : null}
    </>
  );
}

interface RowActions {
  onCancel: () => void;
  onRetry: () => void;
  onConfirm: () => void;
  onStop: () => void;
}

/** Stop (a live recording, keeping it), Cancel (an active one) or Retry (a finished one). */
function Actions({
  download,
  recording,
  onCancel,
  onRetry,
  onStop,
}: { download: Download; recording: boolean } & Omit<RowActions, "onConfirm">) {
  const active = download.state === "queued" || download.state === "running";
  const retryable = download.state === "failed" || download.state === "cancelled";
  return (
    <>
      {recording ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Stop recording, keeping it"
          onClick={onStop}
        >
          <Square className="size-5" />
        </Button>
      ) : null}
      {active ? (
        <Button variant="ghostDestructive" size="icon" aria-label="Cancel" onClick={onCancel}>
          <X className="size-5" />
        </Button>
      ) : null}
      {retryable ? (
        <Button variant="ghost" size="icon" aria-label="Retry" onClick={onRetry}>
          <RotateCcw className="size-5" />
        </Button>
      ) : null}
    </>
  );
}

/**
 * One download in the queue: a thumbnail, the title, its state line and one action; a live
 * recording also Stop, which keeps what it has (Cancel throws it away).
 */
export function QueueRow({
  download,
  progress,
  mine,
  showOwner,
  onConfirm,
  ...actions
}: {
  download: Download;
  progress: DownloadProgress | null;
  /** The viewer's own: only its owner can use their cookies for it. */
  mine: boolean;
  showOwner: boolean;
} & RowActions) {
  const live = progress ?? download.progress;
  const recording = download.state === "running" && live?.phase === "recording";
  const title = download.title ?? download.url;
  const source = [...(showOwner ? [download.owner.displayName] : []), download.extractor].join(
    " · ",
  );
  const cookies = mine ? "with your cookies" : "with their cookies";
  return (
    <li className="flex gap-3 border-t border-border py-3.5 first:border-t-0 md:gap-4">
      <span className="grid aspect-video w-24 shrink-0 place-items-center rounded-[0.5rem] bg-raised md:w-30">
        <Film className="size-5 text-muted-foreground" aria-hidden />
      </span>
      {/* grid-cols-1 (a minmax(0, 1fr) column) lets the title and state line truncate instead of
          widening the row, and with it the page, on a phone. */}
      <div className="grid min-w-0 flex-1 grid-cols-1 content-start gap-1.5">
        <p className="truncate font-medium">{title}</p>
        <StateLine
          download={download}
          progress={live}
          source={source}
          note={download.withCookies ? cookies : null}
        />
        <Notes download={download} mine={mine} onConfirm={onConfirm} />
      </div>
      <Actions download={download} recording={recording} {...actions} />
    </li>
  );
}
