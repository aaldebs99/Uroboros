import { CircleAlert } from "lucide-react";

import { BulkMark, BulkSetting, MixedOption } from "@/components/ui/bulk-mark";
import { Button } from "@/components/ui/button";
import { Field, SelectField } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioChoice } from "@/components/ui/radio";
import { SettingsRow } from "@/components/ui/settings-row";

import type { EveryUnit, FormValues, SectionProps } from "./formValues";

const DELAYS = [0, 6, 12, 24, 48, 72] as const;

const Choice = RadioChoice;

const UNITS: [EveryUnit, string][] = [
  ["minutes", "Minutes"],
  ["hours", "Hours"],
  ["days", "Days"],
];

/** What each way to check does, behind the `!` by the heading: on a click or a tap. */
function HowChecksWork() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-my-2"
          aria-label="How checks work"
        >
          <CircleAlert aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-80 gap-2 text-sm">
        <p>
          <span className="font-medium">Push from YouTube:</span> YouTube tells Uroboros about a new
          video within seconds, through Google's WebSub hub. Google doesn't promise every
          notification arrives, so a backup check also runs as often as you pick.
        </p>
        <p>
          <span className="font-medium">Every, or on a cron schedule:</span> Uroboros looks at
          YouTube's public feed, and lists the channel in full only when the feed shows something
          new. Other sites are listed in full each time.
        </p>
        <p>
          <span className="font-medium">Manually:</span> only when you press Check now.
        </p>
      </PopoverContent>
    </Popover>
  );
}

/** Every N minutes, hours or days: the schedule, or push's backup check. */
function EveryFields({ v, set, label }: Pick<SectionProps, "v" | "set"> & { label: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,8rem)_minmax(0,12rem)] gap-3">
      <Field
        label={label}
        type="number"
        min={1}
        required
        value={v.everyValue}
        onChange={(e) => {
          set("everyValue", e.target.value);
        }}
      />
      <SelectField
        label="Unit"
        value={v.everyUnit}
        onChange={(e) => {
          set("everyUnit", e.target.value as EveryUnit);
        }}
      >
        {UNITS.map(([unit, label]) => (
          <option key={unit} value={unit}>
            {label}
          </option>
        ))}
      </SelectField>
    </div>
  );
}

/** Push's backup interval, and why it may not push. */
function PushFields({ v, set, pushOffered }: SectionProps & { pushOffered: boolean }) {
  return (
    <div className="grid gap-2">
      <EveryFields v={v} set={set} label="Backup check every" />
      <p className="text-xs text-muted-foreground">
        {pushOffered
          ? "Push does the work; the backup catches anything Google doesn't deliver."
          : "Push is off on this server (it needs UROBOROS_PUBLIC_BASE_URL): only the backup check runs."}
      </p>
    </div>
  );
}

/** The picked way's own fields: its interval, its cron, or what manual means. */
function ScheduleDetail({
  v,
  set,
  kind,
  isNew,
  pushOffered,
  mode,
}: SectionProps & { isNew: boolean; pushOffered: boolean; mode: FormValues["scheduleMode"] }) {
  switch (mode) {
    case "manual":
      return (
        <p className="text-xs text-muted-foreground">
          {isNew
            ? "Only when you press Check now. It takes stock once when you subscribe."
            : "Only when you press Check now."}
        </p>
      );
    case "websub":
      return <PushFields v={v} set={set} kind={kind} pushOffered={pushOffered} />;
    case "interval":
      return <EveryFields v={v} set={set} label="Check every" />;
    case "cron":
      return (
        <Field
          label="Cron schedule"
          mono
          required
          value={v.cron}
          help={`Minute, hour, day of month, month, day of week, in ${v.timezone}. 0 9 * * * checks every day at 09:00; 0 */6 * * * every 6 hours.`}
          onChange={(e) => {
            set("cron", e.target.value);
          }}
        />
      );
  }
}

/**
 * How to check: when YouTube pushes a new video (a YouTube channel's, where the server has a public
 * URL), every N minutes, hours or days, on a cron in the browser's timezone, or manually (only Check
 * now, after the one check that takes stock when subscribing). Editing several that differ, no way
 * is picked until one is.
 */
function Schedule(props: SectionProps & { isNew: boolean; pushOffered: boolean }) {
  const { v, set, bulk, pushOffered } = props;
  const mode = bulk?.mixed("schedule") === true ? null : v.scheduleMode;
  // A subscription checking by push keeps showing it where push is off now, to say so.
  const showPush = pushOffered || mode === "websub";
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 flex items-center gap-1 text-sm font-medium">
        Check for new videos <HowChecksWork />
      </legend>
      <div className="flex flex-wrap gap-x-6">
        {showPush ? (
          <Choice
            name="schedule"
            label="Push from YouTube"
            checked={mode === "websub"}
            onPick={() => {
              set("scheduleMode", "websub");
            }}
          />
        ) : null}
        <Choice
          name="schedule"
          label="Every"
          checked={mode === "interval"}
          onPick={() => {
            set("scheduleMode", "interval");
          }}
        />
        <Choice
          name="schedule"
          label="On a cron schedule"
          checked={mode === "cron"}
          onPick={() => {
            set("scheduleMode", "cron");
          }}
        />
        <Choice
          name="schedule"
          label="Manually"
          checked={mode === "manual"}
          onPick={() => {
            set("scheduleMode", "manual");
          }}
        />
      </div>
      <BulkMark marks={bulk} unit="schedule" label="Check for new videos" />
      {mode === null ? null : <ScheduleDetail {...props} mode={mode} />}
    </fieldset>
  );
}

/** When to check, and (with auto-download) how long to wait before downloading. */
export function When(props: SectionProps & { isNew: boolean; pushOffered: boolean }) {
  const { v, set, bulk } = props;
  const mixedDelay = bulk?.mixed("delayHours") === true;
  // A video someone picks by hand downloads when they pick it: the wait is auto-download's, and
  // editing several, shown unless auto-download is off for them all.
  const waits = v.autoDownload || bulk?.mixed("autoDownload") === true;
  return (
    <SettingsRow label="When" wide>
      <Schedule {...props} />
      {waits ? (
        <BulkSetting marks={bulk} unit="delayHours" label="Wait before downloading" showsMixed>
          <SelectField
            label="Wait before downloading"
            help="SponsorBlock segments are submitted in the hours after a video goes up."
            value={mixedDelay ? "" : String(v.delayHours)}
            onChange={(e) => {
              set("delayHours", Number(e.target.value));
            }}
          >
            <MixedOption show={mixedDelay} />
            {DELAYS.map((h) => (
              <option key={h} value={h}>
                {h === 0 ? "Don't wait" : `${String(h)} hours`}
              </option>
            ))}
          </SelectField>
        </BulkSetting>
      ) : null}
    </SettingsRow>
  );
}
