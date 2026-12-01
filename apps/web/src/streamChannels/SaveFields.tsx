import { Checkbox } from "@/components/ui/checkbox";
import { Field, SelectField } from "@/components/ui/field";

import { rateChoices, rateLabel, rateOf, rateValue } from "./checkRate";

/** What a person decides as they save a stream channel, or change it later. */
export interface ChannelChoices {
  name: string;
  /** How often it is checked in the background, in minutes; null never. */
  checkMinutes: number | null;
  notify: boolean;
}

/**
 * The fields of a saved stream channel (docs/streams.md#channels): what to call it, how often to
 * check whether it is live, and whether to notify when it goes live (moot while it is never
 * checked, so off then).
 */
export function SaveFields({
  value,
  onChange,
  nameError,
}: {
  value: ChannelChoices;
  onChange: (next: ChannelChoices) => void;
  nameError?: string | undefined;
}) {
  const checked = value.checkMinutes !== null;
  return (
    <div className="grid gap-3.5">
      <Field
        label="Name"
        value={value.name}
        maxLength={200}
        error={nameError}
        onChange={(e) => {
          onChange({ ...value, name: e.target.value });
        }}
      />
      <SelectField
        label="Check if it's live"
        value={rateValue(value.checkMinutes)}
        onChange={(e) => {
          onChange({ ...value, checkMinutes: rateOf(e.target.value) });
        }}
      >
        {rateChoices(value.checkMinutes).map((m) => (
          <option key={rateValue(m)} value={rateValue(m)}>
            {rateLabel(m)}
          </option>
        ))}
      </SelectField>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <Checkbox
          checked={checked && value.notify}
          disabled={!checked}
          onChange={(e) => {
            onChange({ ...value, notify: e.target.checked });
          }}
        />
        Notify me when it goes live
      </label>
    </div>
  );
}
