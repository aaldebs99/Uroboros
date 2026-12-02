import type { ReactNode } from "react";

import type { BulkMarks } from "@/lib/bulkForm";

import { Button } from "./button";

/** A setting's control, which takes focus back from Reset. */
const SETTING_CONTROL = "input, select, textarea, button[role=switch]";

/**
 * A setting's state in a bulk edit (docs/automation.md#editing-several-at-once; the design system's
 * "Mixed and Will change"): "Mixed" while the picked items differ on it and it is untouched, then
 * "Will change" with Reset once changed. Nothing in a one-item form (`marks` undefined).
 */
export function BulkMark<U extends string>({
  marks,
  unit,
  label,
  showsMixed = false,
}: {
  marks: BulkMarks<U> | undefined;
  unit: U;
  /** The setting's name, for Reset's screen-reader name. */
  label: string;
  /** The control says "Mixed" itself (a placeholder, a select's choice): the note is spoken only. */
  showsMixed?: boolean;
}) {
  if (marks === undefined) return null;
  if (marks.dirty(unit)) {
    return (
      <span className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full border border-primary/45 px-2 py-0.5 font-medium text-primary">
          Will change
        </span>
        <Button
          type="button"
          variant="quiet"
          size="compact"
          className="h-7 px-2 max-md:h-11"
          onClick={(e) => {
            // Reset leaves with the change: focus goes back to the setting's own control.
            const control = e.currentTarget
              .closest("[data-bulk-setting], fieldset")
              ?.querySelector<HTMLElement>(SETTING_CONTROL);
            marks.reset(unit);
            control?.focus();
          }}
        >
          Reset <span className="sr-only">{label}</span>
        </Button>
      </span>
    );
  }
  if (marks.mixed(unit)) {
    return (
      <span className={showsMixed ? "sr-only" : "text-xs text-muted-foreground"}>
        Mixed<span className="sr-only">: {label} differs between them</span>
      </span>
    );
  }
  return null;
}

/** A control with its bulk mark under it; the control alone in a one-item form. */
export function BulkSetting<U extends string>({
  marks,
  unit,
  label,
  showsMixed = false,
  children,
}: {
  marks: BulkMarks<U> | undefined;
  unit: U;
  label: string;
  /** The control says "Mixed" itself (`BulkMark`). */
  showsMixed?: boolean;
  children: ReactNode;
}) {
  if (marks === undefined) return <>{children}</>;
  // Top-aligned, so a mark under one field of a row doesn't push its neighbour's help down.
  return (
    <div data-bulk-setting className="grid content-start gap-1">
      {children}
      <BulkMark marks={marks} unit={unit} label={label} showsMixed={showsMixed} />
    </div>
  );
}

/** A select's "Mixed" choice, shown while the picked items differ on it. */
export function MixedOption({ show }: { show: boolean }) {
  return show ? (
    <option value="" disabled>
      Mixed
    </option>
  ) : null;
}

/** A text field's value: empty with "Mixed" in it while the picked items differ on it. */
export function mixedText<U extends string>(
  marks: BulkMarks<U> | undefined,
  unit: U,
  value: string,
): { value: string; placeholder?: string } {
  return marks?.mixed(unit) === true ? { value: "", placeholder: "Mixed" } : { value };
}
