import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { Checkbox } from "./checkbox";

/**
 * A list row that select mode can pick (docs/automation.md#editing-several-at-once): outside it a
 * plain `<li>`; in it the whole row is the checkbox's label, filled while picked. The row's own
 * links and buttons must leave while it is selectable.
 */
export function SelectableRow({
  select,
  className,
  checkboxClassName,
  children,
}: {
  select?:
    | {
        checked: boolean;
        onChange: (on: boolean) => void;
        /** The checkbox's name: "Select Blender". */
        label: string;
      }
    | undefined;
  className?: string;
  /** Where the checkbox sits (a tile's, over its thumbnail). */
  checkboxClassName?: string;
  children: ReactNode;
}) {
  // `min-w-0`: in a grid list, a row's truncated text mustn't set the list's width.
  if (select === undefined) return <li className={cn("min-w-0", className)}>{children}</li>;
  return (
    <li className="min-w-0">
      <label
        className={cn(className, "cursor-pointer", select.checked && "bg-accent hover:bg-accent")}
      >
        <Checkbox
          {...(checkboxClassName === undefined ? {} : { className: checkboxClassName })}
          aria-label={select.label}
          checked={select.checked}
          onChange={(e) => {
            select.onChange(e.target.checked);
          }}
        />
        {children}
      </label>
    </li>
  );
}
