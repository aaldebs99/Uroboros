import { BULK_MAX, type Subscription } from "@uroboros/contract";
import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";

import { errorText } from "@/api/client";
import { useSubscriptions } from "@/api/subscriptions";
import { BackLink } from "@/components/ui/back-link";
import { Notice } from "@/components/ui/notice";
import { PageHeader } from "@/components/ui/page-header";
import { settingsColumn } from "@/components/ui/settings-column";
import { cn } from "@/lib/utils";

import { BulkSubscriptionForm } from "./BulkSubscriptionForm";

/** The page's frame in every state: the way back to Subscriptions above it. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <section className={cn(settingsColumn, "gap-6")}>
      <BackLink to="/subscriptions">Subscriptions</BackLink>
      {children}
    </section>
  );
}

/** "Alpha, Beta and 2 more". */
function names(subs: readonly Subscription[]): string {
  const shown = subs.slice(0, 2).map((s) => s.title ?? s.url);
  const rest = subs.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${String(rest)} more` : shown.join(", ");
}

/**
 * `/subscriptions/edit?ids=…`: the subscriptions picked in the list's select mode, edited together
 * (docs/automation.md#editing-several-at-once). Ids that are no longer the person's are left out,
 * and said so.
 */
export function BulkEditPage({ ids }: { ids: string[] }) {
  const list = useSubscriptions();
  if (list.isError) {
    return (
      <Frame>
        <p className="text-destructive">{errorText(list.error)}</p>
      </Frame>
    );
  }
  if (list.data === undefined) {
    return (
      <Frame>
        <LoaderCircle className="size-5 animate-spin text-muted-foreground" aria-label="Loading" />
      </Frame>
    );
  }
  const byId = new Map(list.data.map((s) => [s.id, s]));
  // A link may name one twice (pasted or edited by hand): each is edited once.
  const asked = [...new Set(ids)];
  const subs = asked.flatMap((id) => byId.get(id) ?? []);
  if (subs.length === 0) {
    return (
      <Frame>
        <p className="text-muted-foreground">None of these subscriptions are here any more.</p>
      </Frame>
    );
  }
  if (subs.length > BULK_MAX) {
    return (
      <Frame>
        <p className="text-muted-foreground">Edit up to {BULK_MAX} subscriptions at a time.</p>
      </Frame>
    );
  }
  const gone = asked.length - subs.length;
  return (
    <Frame>
      <PageHeader
        showTitle
        title={`Edit ${String(subs.length)} subscription${subs.length === 1 ? "" : "s"}`}
        description={names(subs)}
      />
      {gone === 0 ? null : (
        <Notice
          tone="warning"
          title={`${String(gone)} of them ${gone === 1 ? "is" : "are"} gone, so ${gone === 1 ? "it's" : "they're"} left out.`}
        />
      )}
      {/* Keyed by the link, not by who is still here: one going meanwhile keeps the changes. */}
      <BulkSubscriptionForm key={asked.join()} subs={subs} />
    </Frame>
  );
}
