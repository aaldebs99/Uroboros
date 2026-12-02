import type { Subscription } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { LoaderCircle } from "lucide-react";
import { useState, type SyntheticEvent } from "react";

import { ApiError, errorText, useInfo } from "@/api/client";
import { subscriptionKeys, updateSubscriptions } from "@/api/subscriptions";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/sonner";
import { useBulkForm } from "@/lib/useBulkForm";

import { durationConflicts, SETTING_LABELS, SUBSCRIPTION_SETTINGS } from "./bulkSettings";
import { toPatch } from "./formValues";
import { isYouTubeSource, pushOffered } from "./pushOffer";
import { SubscriptionSettings } from "./SubscriptionForm";

const subscriptions = (n: number) => `${String(n)} subscription${n === 1 ? "" : "s"}`;

/** Why a save was refused, in words for the person; the list is fetched again when one is gone. */
function refusal(err: unknown): string {
  if (err instanceof ApiError && err.status === 413) {
    return "That's too much to save at once. Select fewer subscriptions.";
  }
  return errorText(err);
}

/**
 * The settings of several subscriptions at once (docs/automation.md#editing-several-at-once), as
 * they were when the page opened: "Mixed" where they differ, "Will change" where changed, and Save
 * sends each its own patch with only those changes, all or nothing.
 */
export function BulkSubscriptionForm({ subs }: { subs: Subscription[] }) {
  const [snapshot] = useState(subs);
  const form = useBulkForm(snapshot, SUBSCRIPTION_SETTINGS, (s) => s.id);
  const websub = useInfo().data?.websub === true;
  const client = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  // Those still here: one gone meanwhile (unsubscribed elsewhere) leaves the form, not its changes.
  const present = new Set(subs.map((s) => s.id));
  const live = snapshot.filter((s) => present.has(s.id));
  const conflicts = durationConflicts(live, form.overlay);
  // Push only where every one may push (a YouTube channel's, on a server with a public URL).
  const push = live.every((s) => pushOffered(isYouTubeSource(s), s.kind, websub));
  const save = async () => {
    const edits = form.patches(toPatch).filter((e) => present.has(e.id));
    if (edits.length === 0) {
      notify.success("Nothing to change.");
      return;
    }
    try {
      await updateSubscriptions(edits);
      await client.invalidateQueries({ queryKey: subscriptionKeys.all });
      notify.success(`Saved ${subscriptions(edits.length)}.`);
      await navigate({ to: "/subscriptions" });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await client.invalidateQueries({ queryKey: subscriptionKeys.all });
      }
      notify.error(refusal(err));
    }
  };
  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    void save().finally(() => {
      setBusy(false);
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      <SubscriptionSettings
        v={form.values}
        set={form.set}
        kind={snapshot[0]?.kind ?? "channel"}
        bulk={form}
        tabs={[]}
        isNew={false}
        pushOffered={push}
      />
      {conflicts.length === 0 ? null : (
        <p role="alert" className="text-sm text-destructive">
          At least is above At most for {conflicts.join(", ")}.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {form.changed.length === 0 ? null : (
          <p className="mr-auto text-sm text-muted-foreground">
            Will change: {form.changed.map((u) => SETTING_LABELS[u]).join(", ")}
          </p>
        )}
        <Button type="submit" disabled={busy || form.changed.length === 0 || conflicts.length > 0}>
          {busy ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Save {subscriptions(live.length)}
        </Button>
      </div>
    </form>
  );
}
