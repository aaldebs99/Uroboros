import type { SiteCookiesView } from "@uroboros/contract";
import { useState } from "react";

import { errorText } from "@/api/client";
import { useRemoveSiteCookies, useSiteCookies } from "@/api/siteCookies";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Notice } from "@/components/ui/notice";
import { notify } from "@/components/ui/sonner";

import { SiteCookiesDialog } from "./SiteCookiesDialog";

const day = (iso: string) => new Date(iso).toLocaleDateString();

function SiteRow({ saved, onRemove }: { saved: SiteCookiesView; onRemove: () => void }) {
  const used = saved.lastUsedAt === null ? "Never used" : `Last used ${day(saved.lastUsedAt)}`;
  return (
    <li className="flex items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="truncate">{saved.site}</span>
          {saved.state === "unreadable" ? <Badge tone="destructive">Save again</Badge> : null}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          Saved {day(saved.savedAt)} · {used}
        </p>
      </div>
      <Button
        variant="destructive"
        size="compact"
        aria-label={`Remove the ${saved.site} cookies`}
        onClick={onRemove}
      >
        Remove
      </Button>
    </li>
  );
}

/**
 * The caller's own cookies (Settings › Logins; docs/downloads.md "Cookies"): the sites they saved
 * some for, when each was last used, and Add cookies, which warns against it first. They are
 * write-only: the server keeps them sealed and never sends them back.
 */
export function SiteCookies() {
  const cookies = useSiteCookies();
  const remove = useRemoveSiteCookies();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  if (cookies.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  // Not when only a later fetch failed: the dialog, open over the list, would go with what it holds.
  if (cookies.isError && cookies.data === undefined) {
    return (
      <Notice tone="destructive" title="Couldn't load your cookies">
        {errorText(cookies.error)}
      </Notice>
    );
  }
  const { enabled, sites } = cookies.data;
  const ask = (site: string) => {
    confirm.ask({
      title: `Remove your ${site} cookies?`,
      description:
        "Failed downloads from it are no longer offered a try with them. This doesn't sign you out of the site: anything made with them stays until you do.",
      confirmLabel: "Remove",
      destructive: true,
      onConfirm: () => {
        remove.mutate(site, {
          onError: (error) => {
            notify.error(`Could not remove the cookies: ${errorText(error)}`);
          },
        });
      },
    });
  };
  return (
    <div className="grid grid-cols-1 gap-4">
      {enabled ? (
        <Button
          variant="secondary"
          className="w-fit"
          onClick={() => {
            setAdding(true);
          }}
        >
          Add cookies
        </Button>
      ) : (
        <Notice tone="warning" title="Saving cookies is off on this server">
          It needs UROBOROS_SECRETS_KEY to keep them encrypted. Ask whoever runs it to set one.
        </Notice>
      )}
      {sites.length === 0 ? null : (
        <ul aria-label="Saved cookies" className="divide-y divide-border border-y border-border">
          {sites.map((saved) => (
            <SiteRow
              key={saved.site}
              saved={saved}
              onRemove={() => {
                ask(saved.site);
              }}
            />
          ))}
        </ul>
      )}
      {adding ? (
        <SiteCookiesDialog
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
      {confirm.dialog}
    </div>
  );
}
