import type { PublicLink, ShareKind } from "@uroboros/contract";
import { Copy } from "lucide-react";

import { errorText, useInfo } from "@/api/client";
import { setLink, stopLink, useShareAction } from "@/api/sharing";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { notify } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";

import { ExpirySelect } from "./ExpirySelect";

/**
 * Where public links point: the server's public address (`UROBOROS_PUBLIC_BASE_URL`) when it has
 * one, so a person browsing on a LAN address still copies a link others can open; else this
 * page's origin.
 */
export function useLinkBase(): string {
  return useInfo().data?.publicBaseUrl ?? window.location.origin;
}

/** Copies a link and says so. */
export function copyLink(url: string): void {
  navigator.clipboard
    .writeText(url)
    .then(() => {
      notify.success("Link copied.");
    })
    .catch(() => {
      notify.error("Could not copy the link; select it and copy it by hand.");
    });
}

/**
 * The public link: on or off (off kills the code for good), the address with Copy, Allow
 * downloads, and an expiry. `query` goes on the address (a video opened at a clip's range); with
 * `prepare`, the thing is made first (a clip's copy; docs/sharing.md#clips), answering its id.
 * `onCopy` hears each copy of the address.
 */
export function LinkSection({
  kind,
  id,
  link,
  query,
  prepare,
  onCopy,
}: {
  kind: ShareKind;
  id: string;
  link: PublicLink | null;
  query?: string | undefined;
  prepare?: (() => Promise<string>) | undefined;
  onCopy?: (() => void) | undefined;
}) {
  const set = useShareAction(setLink);
  const stop = useShareAction(stopLink);
  const base = useLinkBase();
  const busy = set.isPending || stop.isPending;
  const fail = (error: unknown) => {
    notify.error(`Could not change the link: ${errorText(error)}`);
  };
  const change = (allowDownload: boolean, expiresAt: string | null) => {
    const go = (target: string) => {
      set.mutate({ kind, id: target, body: { allowDownload, expiresAt } }, { onError: fail });
    };
    if (prepare === undefined) go(id);
    else prepare().then(go, fail);
  };
  const address =
    link === null ? "" : `${base}${link.path}${query === undefined ? "" : `?${query}`}`;
  return (
    <section aria-label="Public link" className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          Public link
          {link?.expired === true ? <Badge tone="warning">Expired</Badge> : null}
        </h3>
        <Switch
          aria-label="Public link"
          checked={link !== null}
          disabled={busy}
          onCheckedChange={(on) => {
            if (on) change(false, null);
            else stop.mutate({ kind, id }, { onError: fail });
          }}
        />
      </div>
      {link === null ? null : (
        <>
          <div className="flex items-center gap-2">
            <input
              readOnly
              aria-label="Link address"
              value={address}
              className="h-10 min-w-0 flex-1 rounded-[0.5rem] border border-foreground/25 bg-transparent px-3 font-mono text-xs outline-none focus-visible:border-primary focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45"
              onFocus={(e) => {
                e.target.select();
              }}
            />
            <Button
              variant="secondary"
              aria-label="Copy link"
              onClick={() => {
                copyLink(address);
                onCopy?.();
              }}
            >
              <Copy aria-hidden /> Copy
            </Button>
          </div>
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <Checkbox
              checked={link.allowDownload}
              disabled={busy}
              onChange={(e) => {
                change(e.target.checked, link.expiresAt);
              }}
            />
            Allow downloads
          </label>
          <ExpirySelect
            label="Link expires"
            expiresAt={link.expiresAt}
            expired={link.expired}
            disabled={busy}
            onChange={(expiresAt) => {
              change(link.allowDownload, expiresAt);
            }}
          />
          <p className="text-xs text-muted-foreground">
            Anyone with the link can watch, and save what they can play.
          </p>
        </>
      )}
    </section>
  );
}
