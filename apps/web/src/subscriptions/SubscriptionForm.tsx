import { MAX_LATEST, type BackfillMode } from "@uroboros/contract";
import { LoaderCircle } from "lucide-react";
import { useState, type SyntheticEvent } from "react";

import { useProfiles } from "@/api/downloads";
import { BulkSetting, MixedOption } from "@/components/ui/bulk-mark";
import { Button } from "@/components/ui/button";
import { Field, SelectField } from "@/components/ui/field";
import { SettingsGroup, SettingsRow } from "@/components/ui/settings-row";
import { Switch } from "@/components/ui/switch";

import { Check, Filters } from "./Filters";
import type { FormValues, SectionProps, SetValue } from "./formValues";
import { Retention } from "./Retention";
import { When } from "./When";

/** Which tabs to follow, in which format; editing several, the format alone (each keeps its tabs). */
function What({ v, set, kind, tabs, bulk }: SectionProps & { tabs: string[] }) {
  const profiles = useProfiles().data ?? [];
  const toggle = (name: string, on: boolean) => {
    set(
      "feeds",
      on
        ? tabs.filter((t) => t === name || v.feeds.includes(t))
        : v.feeds.filter((f) => f !== name),
    );
  };
  return (
    <SettingsRow
      label="What"
      wide
      description={
        bulk === undefined
          ? "Which tabs to follow, in which format."
          : "In which format. Each keeps the tabs it follows."
      }
    >
      {kind === "channel" && bulk === undefined ? (
        <div className="flex flex-wrap gap-x-6" role="group" aria-label="Tabs">
          {tabs.map((t) => (
            <Check
              key={t}
              label={t}
              checked={v.feeds.includes(t)}
              disabled={v.feeds.length === 1 && v.feeds.includes(t)}
              onChange={(on) => {
                toggle(t, on);
              }}
            />
          ))}
        </div>
      ) : null}
      <BulkSetting marks={bulk} unit="profileId" label="Format" showsMixed>
        <SelectField
          label="Format"
          value={bulk?.mixed("profileId") === true ? "" : v.profileId}
          onChange={(e) => {
            set("profileId", e.target.value);
          }}
        >
          <MixedOption show={bulk?.mixed("profileId") === true} />
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </SelectField>
      </BulkSetting>
    </SettingsRow>
  );
}

function Backfill({ v, set, kind }: SectionProps) {
  const choices: [BackfillMode, string][] = [
    ["none", "None, only new uploads"],
    ...(kind === "channel"
      ? ([["newest", `The newest of each tab (up to ${String(MAX_LATEST)})`]] as [
          BackfillMode,
          string,
        ][])
      : []),
    ["all", "All of them"],
  ];
  return (
    <SettingsRow
      label="Download existing videos"
      wide
      description="What's already there when you subscribe. It downloads behind anything you paste."
    >
      <fieldset className="grid gap-1">
        <legend className="sr-only">Download existing videos</legend>
        {choices.map(([mode, label]) => (
          <label key={mode} className="flex min-h-11 items-center gap-3">
            <input
              type="radio"
              name="backfill"
              className="size-4.5 accent-primary"
              checked={v.backfillMode === mode}
              onChange={() => {
                set("backfillMode", mode);
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {v.backfillMode === "newest" ? (
        <Field
          label="How many of each tab"
          type="number"
          min={1}
          max={MAX_LATEST}
          value={v.backfillCount}
          onChange={(e) => {
            set("backfillCount", e.target.value);
          }}
        />
      ) : null}
    </SettingsRow>
  );
}

/** A switch row's switch: off while "Mixed", with its mark under it. */
function Toggle({
  v,
  set,
  bulk,
  unit,
  label,
}: SectionProps & { unit: "autoDownload" | "notify"; label: string }) {
  return (
    <BulkSetting marks={bulk} unit={unit} label={label}>
      <Switch
        aria-label={label}
        checked={bulk?.mixed(unit) !== true && v[unit]}
        onCheckedChange={(on) => {
          set(unit, on);
        }}
      />
    </BulkSetting>
  );
}

/**
 * The settings, for a new subscription (with its backfill), an edit, or several at once (`bulk`,
 * docs/automation.md#editing-several-at-once).
 */
export function SubscriptionSettings(
  props: SectionProps & { tabs: string[]; isNew: boolean; pushOffered: boolean },
) {
  const { isNew, pushOffered, tabs } = props;
  return (
    <SettingsGroup title="Settings">
      <What {...props} tabs={tabs} />
      <SettingsRow
        label="Auto-download"
        description="Download new videos that pass the filters as soon as a check finds them. Off, they wait in Recent activity for you to pick."
      >
        <Toggle {...props} unit="autoDownload" label="Download new videos automatically" />
      </SettingsRow>
      <When {...props} isNew={isNew} pushOffered={pushOffered} />
      <Filters {...props} />
      {isNew ? <Backfill {...props} /> : null}
      <Retention {...props} />
      <SettingsRow label="Notifications" description="A push when a check finds new videos.">
        <Toggle {...props} unit="notify" label="Notify me about new videos" />
      </SettingsRow>
    </SettingsGroup>
  );
}

/** The subscription settings, for a new subscription (with its backfill) or an edit. */
export function SubscriptionForm({
  initial,
  kind,
  tabs,
  isNew,
  pushOffered,
  submitLabel,
  onSubmit,
}: {
  initial: FormValues;
  kind: "channel" | "playlist";
  tabs: string[];
  isNew: boolean;
  /** Push from YouTube is a way to check it may pick (`pushOffered`). */
  pushOffered: boolean;
  submitLabel: string;
  onSubmit: (values: FormValues) => Promise<void>;
}) {
  const [v, setValues] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set: SetValue = (key, value) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  };
  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    void onSubmit(v).finally(() => {
      setBusy(false);
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      <SubscriptionSettings
        v={v}
        set={set}
        kind={kind}
        tabs={tabs}
        isNew={isNew}
        pushOffered={pushOffered}
      />
      <Button type="submit" className="justify-self-end" disabled={busy}>
        {busy ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
        {submitLabel}
      </Button>
    </form>
  );
}
