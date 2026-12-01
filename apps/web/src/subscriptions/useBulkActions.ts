import type { Subscription } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Pause, Pencil, Play, RefreshCw, Trash2 } from "lucide-react";
import type { ReactNode } from "react";

import { errorText } from "@/api/client";
import {
  checkSubscriptions,
  deleteSubscriptions,
  subscriptionKeys,
  updateSubscriptions,
} from "@/api/subscriptions";
import { useConfirm } from "@/components/ui/confirm";
import type { SelectionAction } from "@/components/ui/selection-bar";
import { notify } from "@/components/ui/sonner";
import type { Selection } from "@/lib/useSelection";

/** After Check now, when to look for the checks having started. */
const RECHECK_AFTER_MS = 2500;

const subscriptions = (n: number) => `${String(n)} subscription${n === 1 ? "" : "s"}`;

/**
 * The selection bar's actions on the picked subscriptions (docs/automation.md#editing-several-at-
 * once): Edit on a page of its own; Check now on the running ones; Pause the running and Resume
 * the paused (each off when none would change); and Unsubscribe, asked first. Each goes all or
 * nothing, and refreshes the list.
 */
export function useBulkActions(
  selection: Selection,
  list: readonly Subscription[],
): { actions: SelectionAction[]; dialog: ReactNode } {
  const client = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const picked = list.filter((s) => selection.has(s.id));
  const running = picked.filter((s) => s.enabled);
  const paused = picked.filter((s) => !s.enabled);
  const refresh = () => client.invalidateQueries({ queryKey: subscriptionKeys.all });
  const run = (work: Promise<unknown>, done: string) => {
    work
      .then(refresh)
      .then(() => {
        notify.success(done);
      })
      .catch((err: unknown) => {
        notify.error(errorText(err));
      });
  };
  const setEnabled = (subs: Subscription[], enabled: boolean) => {
    run(
      updateSubscriptions(subs.map((s) => ({ id: s.id, patch: { enabled } }))),
      `${enabled ? "Resumed" : "Paused"} ${subscriptions(subs.length)}.`,
    );
  };
  const check = () => {
    const left = paused.length > 0 ? `; ${String(paused.length)} paused left out` : "";
    run(checkSubscriptions(running.map((s) => s.id)), `Checking ${String(running.length)}${left}.`);
    // The jobs take their leases a moment later; look again then, so polling starts.
    setTimeout(() => void refresh(), RECHECK_AFTER_MS);
  };
  const unsubscribe = () => {
    const ids = picked.map((s) => s.id);
    confirm.ask({
      title: `Unsubscribe from ${subscriptions(ids.length)}?`,
      description:
        "Downloads they queued that have not started are cancelled. Videos already in your library stay.",
      confirmLabel: "Unsubscribe",
      destructive: true,
      onConfirm: () => {
        run(deleteSubscriptions(ids), `Unsubscribed from ${subscriptions(ids.length)}.`);
        selection.stop();
      },
    });
  };
  return {
    actions: [
      {
        label: "Edit",
        icon: Pencil,
        primary: true,
        onSelect: () => {
          const ids = picked.map((s) => s.id).join(",");
          void navigate({ href: `/subscriptions/edit?ids=${ids}` });
        },
      },
      { label: "Check now", icon: RefreshCw, disabled: running.length === 0, onSelect: check },
      {
        label: "Pause",
        icon: Pause,
        disabled: running.length === 0,
        onSelect: () => {
          setEnabled(running, false);
        },
      },
      {
        label: "Resume",
        icon: Play,
        disabled: paused.length === 0,
        onSelect: () => {
          setEnabled(paused, true);
        },
      },
      { label: "Unsubscribe", icon: Trash2, destructive: true, onSelect: unsubscribe },
    ],
    dialog: confirm.dialog,
  };
}
