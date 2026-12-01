import type { Subscription } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Pause, Play, RefreshCw } from "lucide-react";

import { errorText, useInfo } from "@/api/client";
import { subscriptionKeys, updateSubscription, useSubscription } from "@/api/subscriptions";
import { SubscriptionBadge } from "@/components/StatusBadge";
import { BackLink } from "@/components/ui/back-link";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { PageHeader } from "@/components/ui/page-header";
import { notify } from "@/components/ui/sonner";
import { settingsColumn } from "@/components/ui/settings-column";
import { cn } from "@/lib/utils";

import { ActivityList } from "./ActivityList";
import { scheduleLabel, sourceLabel } from "./format";
import { fromSubscription, toPatch } from "./formValues";
import { LatestButton } from "./LatestDialog";
import { SubscriptionForm } from "./SubscriptionForm";
import { useSubscriptionActions } from "./SubscriptionsPage";
import { isYouTubeSource, pushOffered } from "./pushOffer";

function Header({ sub }: { sub: Subscription }) {
  const actions = useSubscriptionActions();
  const pushOn = useInfo().data?.websub;
  return (
    <>
      <PageHeader
        showTitle
        title={sub.title ?? sub.url}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {sourceLabel(sub)} · {scheduleLabel(sub, { pushOn })}
            <SubscriptionBadge sub={sub} />
          </span>
        }
        action={
          <div className="flex flex-wrap gap-2">
            {sub.enabled ? (
              <>
                <Button
                  variant="secondary"
                  onClick={() => {
                    actions.check(sub);
                  }}
                >
                  <RefreshCw aria-hidden /> Check now
                </Button>
                <LatestButton sub={sub} />
                <Button
                  variant="quiet"
                  onClick={() => {
                    actions.setEnabled(sub, false);
                  }}
                >
                  <Pause aria-hidden /> Pause
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                onClick={() => {
                  actions.setEnabled(sub, true);
                }}
              >
                <Play aria-hidden /> Resume
              </Button>
            )}
          </div>
        }
      />
      {actions.dialog}
    </>
  );
}

/** The settings form; saving sends only what changed. */
function Settings({ sub }: { sub: Subscription }) {
  const client = useQueryClient();
  const websub = useInfo().data?.websub === true;
  const initial = fromSubscription(sub);
  return (
    <SubscriptionForm
      key={sub.id}
      initial={initial}
      kind={sub.kind}
      tabs={sub.tabs.map((t) => t.name)}
      isNew={false}
      pushOffered={pushOffered(isYouTubeSource(sub), sub.kind, websub)}
      submitLabel="Save changes"
      onSubmit={async (values) => {
        const patch = toPatch(values, initial);
        if (Object.keys(patch).length === 0) {
          notify.success("Nothing to change.");
          return;
        }
        try {
          await updateSubscription(sub.id, patch);
          await client.invalidateQueries({ queryKey: subscriptionKeys.all });
          notify.success("Saved.");
        } catch (err) {
          notify.error(errorText(err));
        }
      }}
    />
  );
}

/** One subscription: its state, settings and what its checks found, in the settings column. */
export function SubscriptionPage({ subscriptionId }: { subscriptionId: string }) {
  const query = useSubscription(subscriptionId);
  const sub = query.data;
  if (query.isError) {
    return (
      <section className={cn(settingsColumn, "gap-6")}>
        <BackLink to="/subscriptions">Subscriptions</BackLink>
        <p className="text-destructive">{errorText(query.error)}</p>
      </section>
    );
  }
  if (sub === undefined) return null;
  return (
    <section className={cn(settingsColumn, "gap-6")}>
      <BackLink to="/subscriptions">Subscriptions</BackLink>
      <Header sub={sub} />
      {sub.error === null ? null : (
        <Notice tone="destructive" title="The last check failed">
          {sub.error.message}
        </Notice>
      )}
      {sub.warning === null ? null : <Notice tone="warning" title={sub.warning} />}
      {sub.channelKey === null ? null : (
        <Link
          to="/library/channels/$channelKey"
          params={{ channelKey: sub.channelKey }}
          className="text-sm text-primary hover:underline"
        >
          Open the channel in your library
        </Link>
      )}
      <Settings sub={sub} />
      <div className="grid gap-2">
        <h2 className="text-base font-bold">Recent activity</h2>
        <ActivityList subscriptionId={sub.id} lastCheckedAt={sub.lastCheckedAt} />
      </div>
    </section>
  );
}
