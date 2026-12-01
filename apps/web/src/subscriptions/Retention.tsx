import { BulkSetting, mixedText } from "@/components/ui/bulk-mark";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { SettingsRow } from "@/components/ui/settings-row";

import { backfillWarning, type SectionProps } from "./formValues";

/**
 * Which of its videos stay in the library: the newest N, and how long a watched one stays. Editing
 * several, each says "Mixed" where they differ, and the backfill warning (a new one's) is gone.
 */
export function Retention({ v, set, bulk }: SectionProps) {
  const warning = bulk === undefined ? backfillWarning(v) : null;
  const days = (label: string, key: "keepLast" | "deleteWatchedAfterDays", help: string) => (
    <BulkSetting marks={bulk} unit={key} label={label} showsMixed>
      <Field
        label={label}
        type="number"
        min={1}
        help={help}
        {...mixedText(bulk, key, v[key])}
        onChange={(e) => {
          set(key, e.target.value);
        }}
      />
    </BulkSetting>
  );
  return (
    <SettingsRow label="Retention" wide description="Kept videos are never removed.">
      <div className="grid gap-3 sm:grid-cols-2">
        {days("Keep only the newest", "keepLast", "Empty keeps them all.")}
        {days("Remove watched after (days)", "deleteWatchedAfterDays", "Empty never removes them.")}
      </div>
      {warning === null ? null : <Notice tone="warning" title={warning} />}
    </SettingsRow>
  );
}
