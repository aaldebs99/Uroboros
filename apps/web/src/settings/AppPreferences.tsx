import { errorText } from "@/api/client";
import { usePreferences, useUpdatePreferences } from "@/api/preferences";
import { Select } from "@/components/ui/select";
import { SettingsRow } from "@/components/ui/settings-row";
import { notify } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";
import { type ThemeChoice, useThemeChoice } from "@/lib/theme";
import { isUiScale, UI_SCALE_STEPS, type UiScale, useUiScale } from "@/lib/uiScale";

const THEMES = {
  system: "Device theme",
  light: "Light",
  dark: "Dark",
} as const satisfies Record<ThemeChoice, string>;

function isThemeChoice(value: string): value is ThemeChoice {
  return value in THEMES;
}

/** "110%" for 1.1. */
function percent(scale: UiScale): string {
  return `${String(Math.round(scale * 100))}%`;
}

/** Whether the mini player is on (docs/library.md "Mini player"), kept on the person's account. */
function MiniPlayerRow() {
  const prefs = usePreferences();
  const save = useUpdatePreferences();
  return (
    <SettingsRow
      label="Mini player"
      description={
        prefs.isError
          ? errorText(prefs.error)
          : "Keep playing in the corner when you leave a video or stream, and offer to go on with it on your other devices. For all your devices."
      }
    >
      <Switch
        aria-label="Mini player"
        checked={prefs.data?.miniPlayer ?? false}
        disabled={prefs.data === undefined}
        onCheckedChange={(miniPlayer) => {
          save.mutate(
            { miniPlayer },
            {
              onError: (error) => {
                notify.error(`Could not save: ${errorText(error)}`);
              },
            },
          );
        }}
      />
    </SettingsRow>
  );
}

/**
 * Settings › Preferences: the theme and the UI's size, on this device (`lib/theme.ts`,
 * `lib/uiScale.ts`), and the mini player, on the person's account. Each saves at once.
 */
export function AppPreferences() {
  const theme = useThemeChoice();
  const size = useUiScale();
  return (
    <div className="grid">
      <SettingsRow label="Appearance" description="On this device.">
        <Select
          aria-label="Appearance"
          className="w-44"
          value={theme.choice}
          onChange={(e) => {
            if (isThemeChoice(e.target.value)) theme.choose(e.target.value);
          }}
        >
          {Object.entries(THEMES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      </SettingsRow>
      <SettingsRow label="Size" description="How large everything is, on this device.">
        <Select
          aria-label="Size"
          className="w-44"
          value={String(size.scale)}
          onChange={(e) => {
            const next = Number(e.target.value);
            if (isUiScale(next)) size.choose(next);
          }}
        >
          {UI_SCALE_STEPS.map((step) => (
            <option key={step} value={String(step)}>
              {percent(step)}
            </option>
          ))}
        </Select>
      </SettingsRow>
      <MiniPlayerRow />
    </div>
  );
}
