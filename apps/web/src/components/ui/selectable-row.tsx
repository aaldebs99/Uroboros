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
  children: ReactNode;
}) {
  if (select === undefined) return <li className={className}>{children}</li>;
  return (
    <li>
      <label
        className={cn(className, "cursor-pointer", select.checked && "bg-accent hover:bg-accent")}
      >
        <Checkbox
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
