import type { ComponentProps } from "react";

import { BulkSetting, mixedText } from "@/components/ui/bulk-mark";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { SettingsRow } from "@/components/ui/settings-row";

import type { SectionProps, SubscriptionSetting } from "./formValues";

const PATTERN_HELP = "Postgres regular expression, case-insensitive. \\b works as a word boundary.";

/** A checkbox row at a full touch-target height; "Mixed" shows it unticked. */
export function Check({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <Checkbox
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
      />
      {label}
    </label>
  );
}

type TextKey = "titleInclude" | "titleExclude" | "minMinutes" | "maxMinutes" | "uploadedAfter";
type FlagKey = "excludeLive" | "excludeShorts";

/**
 * What a check lets through: title patterns, lengths, an upload date, and leaving live streams (and
 * on a playlist, Shorts) out. Editing several, each says "Mixed" where they differ.
 */
export function Filters({ v, set, kind, bulk }: SectionProps) {
  const text = (label: string, key: TextKey, extra: Partial<ComponentProps<typeof Field>> = {}) => (
    <BulkSetting
      marks={bulk}
      unit={key satisfies SubscriptionSetting}
      label={label}
      // A date field shows no placeholder: its note says "Mixed".
      showsMixed={extra.type !== "date"}
    >
      <Field
        label={label}
        {...extra}
        {...mixedText(bulk, key, v[key])}
        onChange={(e) => {
          set(key, e.target.value);
        }}
      />
    </BulkSetting>
  );
  const pattern = (label: string, key: "titleInclude" | "titleExclude") =>
    text(label, key, { mono: true, help: PATTERN_HELP });
  const minutes = (label: string, key: "minMinutes" | "maxMinutes") =>
    text(label, key, { type: "number", min: 0, inputMode: "decimal" });
  const flag = (label: string, key: FlagKey) => (
    <BulkSetting marks={bulk} unit={key} label={label}>
      <Check
        label={label}
        checked={bulk?.mixed(key) !== true && v[key]}
        onChange={(on) => {
          set(key, on);
        }}
      />
    </BulkSetting>
  );
  // A channel leaves Shorts out by not following its Shorts tab; editing several, any playlist.
  const shorts = bulk === undefined ? kind === "playlist" : bulk.applies("excludeShorts");
  return (
    <SettingsRow label="Filters" wide description="New videos must pass all of these.">
      {pattern("Title must match", "titleInclude")}
      {pattern("Title must not match", "titleExclude")}
      <div className="grid gap-3 sm:grid-cols-2">
        {minutes("At least (minutes)", "minMinutes")}
        {minutes("At most (minutes)", "maxMinutes")}
      </div>
      {text("Uploaded on or after", "uploadedAfter", { type: "date" })}
      <div className="flex flex-wrap gap-x-6">
        {flag("Exclude live streams", "excludeLive")}
        {shorts ? flag("Exclude Shorts", "excludeShorts") : null}
      </div>
    </SettingsRow>
  );
}
