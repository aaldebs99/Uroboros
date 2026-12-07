import { BULK_MAX } from "@uroboros/contract";
import { ListChecks, MoreVertical, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { DESKTOP_QUERY, useMediaQuery } from "@/lib/media";
import type { Selection } from "@/lib/useSelection";
import { cn } from "@/lib/utils";

import { Button } from "./button";
import { ResponsiveMenu } from "./responsive-menu";

/** An action on every picked item. */
export interface SelectionAction {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  /** The bar's one main action (Edit): filled, and on a phone the one kept out of the menu. */
  primary?: boolean;
  /** Remove and the like: tonal danger, and set apart in the phone's menu. */
  destructive?: boolean;
  /** Nothing picked would change (Resume with none paused). */
  disabled?: boolean;
}

const variantOf = (a: SelectionAction) =>
  a.primary === true ? "primary" : a.destructive === true ? "destructive" : "secondary";

/** "Select all" ("Select all shown" when more are still to load), or once all are picked "Select none". */
function AllOrNone({
  selection,
  more,
  ref,
}: {
  selection: Selection;
  more: boolean;
  ref: React.Ref<HTMLButtonElement>;
}) {
  return (
    <Button
      ref={ref}
      variant="quiet"
      size="compact"
      className="max-md:h-11"
      onClick={selection.allSelected ? selection.selectNone : selection.selectAll}
    >
      {selection.allSelected ? "Select none" : more ? "Select all shown" : "Select all"}
    </Button>
  );
}

/** A phone's second row: the main action wide, the others in a bottom sheet. */
function PhoneActions({
  actions,
  usable,
}: {
  actions: readonly SelectionAction[];
  usable: (a: SelectionAction) => boolean;
}) {
  const main = actions.find((a) => a.primary === true);
  const rest = actions.filter((a) => a !== main && usable(a));
  return (
    <div className="flex items-center gap-2">
      {main === undefined ? null : (
        <Button className="flex-1" disabled={!usable(main)} onClick={main.onSelect}>
          <main.icon aria-hidden /> {main.label}
        </Button>
      )}
      {rest.length === 0 ? null : (
        <ResponsiveMenu
          title="More actions"
          actions={rest.map((a) => ({
            label: a.label,
            icon: a.icon,
            onSelect: a.onSelect,
            ...(a.destructive === true ? { destructive: true, separated: true } : {}),
          }))}
          trigger={
            <Button variant="icon" size="icon" className="size-11" aria-label="More actions">
              <MoreVertical aria-hidden />
            </Button>
          }
        />
      )}
    </div>
  );
}

/**
 * A list's select mode (docs/automation.md#editing-several-at-once; the design system's "Select
 * mode"). Off, a muted count and a quiet Select. On, a bar that stays under the top bar: leave,
 * how many are picked, Select all or none, and the actions on them all, from `md` up in one row
 * and on a phone the main one wide beside More actions. Nothing picked, or more than `limit`, and
 * no action runs. Over a paged list (`more`) it counts only the picks, and Select all picks what
 * is shown.
 */
export function SelectionBar({
  selection,
  noun: [one, many],
  actions,
  limit = BULK_MAX,
  more = false,
}: {
  selection: Selection;
  /** What the list holds: ["subscription", "subscriptions"]. */
  noun: readonly [string, string];
  actions: readonly SelectionAction[];
  limit?: number;
  /** The list has more than it has loaded, so its length counts nothing. */
  more?: boolean;
}) {
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const selectButton = useRef<HTMLButtonElement>(null);
  const allButton = useRef<HTMLButtonElement>(null);
  const wasActive = useRef(selection.active);
  // Starting puts focus in the bar; leaving gives it back to Select.
  useEffect(() => {
    if (selection.active === wasActive.current) return;
    wasActive.current = selection.active;
    (selection.active ? allButton : selectButton).current?.focus();
  }, [selection.active]);
  if (!selection.active) {
    return (
      <div className="flex min-h-11 items-center gap-3">
        <p className="mr-auto text-sm text-muted-foreground">
          {more ? null : `${String(selection.total)} ${selection.total === 1 ? one : many}`}
        </p>
        <Button
          ref={selectButton}
          variant="quiet"
          size="compact"
          className="max-md:h-11"
          onClick={selection.start}
        >
          <ListChecks aria-hidden /> Select
        </Button>
      </div>
    );
  }
  const over = selection.count > limit;
  const usable = (a: SelectionAction) => a.disabled !== true && selection.count > 0 && !over;
  return (
    <div
      role="group"
      aria-label={`Selected ${many}`}
      className="sticky top-12 z-10 grid gap-2 border-b border-border bg-background py-2 md:top-14"
    >
      <div className={cn("flex items-center gap-2", desktop && "flex-wrap")}>
        <Button
          variant="ghost"
          size="icon"
          className="max-md:size-11"
          aria-label="Leave select mode"
          onClick={selection.stop}
        >
          <X aria-hidden />
        </Button>
        <p aria-live="polite" className="mr-auto min-w-0 truncate text-sm font-medium">
          {more
            ? `${String(selection.count)} selected`
            : `${String(selection.count)} of ${String(selection.total)} selected`}
        </p>
        <AllOrNone selection={selection} more={more} ref={allButton} />
        {desktop
          ? actions.map((a) => (
              <Button
                key={a.label}
                variant={variantOf(a)}
                size="compact"
                disabled={!usable(a)}
                onClick={a.onSelect}
              >
                <a.icon aria-hidden /> {a.label}
              </Button>
            ))
          : null}
      </div>
      {desktop ? null : <PhoneActions actions={actions} usable={usable} />}
      {over ? <p className="text-xs text-muted-foreground">Up to {limit} at a time</p> : null}
    </div>
  );
}
