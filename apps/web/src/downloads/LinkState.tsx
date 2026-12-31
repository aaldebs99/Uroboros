import { cookiesMayHelp, type DownloadRequest } from "@uroboros/contract";
import { Loader } from "lucide-react";

import { failureText, rateLimitWait } from "./errorText";
import { LoginHint } from "./LoginHint";
import { CookiesFailed, TryWithCookies } from "./TryWithCookies";
import { YtDlpDetails } from "./YtDlpDetails";

/** A pasted link still being looked at, or waiting out its site's rate limit to be. */
export function LookingAtLink({ link }: { link: DownloadRequest | undefined }) {
  const waiting = link?.errorKind === "rate_limited" && link.retryAt !== null ? link.retryAt : null;
  return (
    <div className="grid justify-items-start gap-1">
      <p className="flex items-center gap-2 text-muted-foreground">
        <Loader className="size-4 animate-spin" aria-hidden />
        {link?.withCookies === true
          ? "Looking at the link with your cookies…"
          : "Looking at the link…"}
      </p>
      {waiting === null ? null : (
        <>
          <p className="text-sm text-muted-foreground">{rateLimitWait(waiting)}</p>
          <TryWithCookies
            kind="request"
            id={link?.id ?? ""}
            name={link?.title ?? link?.url ?? ""}
            site={link?.site ?? null}
          />
        </>
      )}
    </div>
  );
}

/** Why a pasted link failed, and the ways on. */
export function FailedLink({ link }: { link: DownloadRequest }) {
  return (
    <div className="grid gap-1">
      <p className="text-destructive">{failureText(link.errorKind)}</p>
      {link.withCookies ? (
        <CookiesFailed kind={link.errorKind} site={link.site} lines={link.stderrTail} />
      ) : null}
      <LoginHint kind={link.errorKind} />
      {cookiesMayHelp(link.errorKind ?? "unknown") ? (
        <TryWithCookies
          kind="request"
          id={link.id}
          name={link.title ?? link.url}
          site={link.site}
        />
      ) : null}
      <YtDlpDetails lines={link.stderrTail} />
    </div>
  );
}
