import {
  DEFAULT_TWITCH_ADS,
  ProxyServer,
  type TwitchAdsSettings as Settings,
} from "@uroboros/contract";
import { useState } from "react";

import { errorText } from "@/api/client";
import { usePreferences, useUpdatePreferences } from "@/api/preferences";
import { Button } from "@/components/ui/button";
import { TextareaField } from "@/components/ui/field";
import { SettingsRow } from "@/components/ui/settings-row";
import { notify } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";

import { ResetDefaults } from "./ResetDefaults";

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** The list as typed: one proxy server a line, blank lines left out. */
const linesOf = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");

/** What is wrong with the list, if anything: the first line that isn't one, or none to skip through. */
function problemWith(skip: boolean, lines: readonly string[]): string | null {
  const bad = lines.find((l) => !ProxyServer.safeParse(l).success);
  if (bad !== undefined) return `${bad} isn't a host:port, such as proxy.example:8080.`;
  if (skip && lines.length === 0) return "Add a proxy server, or turn skipping off.";
  return null;
}

/**
 * Settings › Twitch ads (docs/streams.md "Twitch ads"): whether the person's Twitch live streams skip
 * Twitch's ads, which saves at once, and the proxy servers their playlists go through, saved with
 * Save (TTV LOL PRO's two until changed); Reset to defaults puts both back. Applies to streams they
 * start or join afterwards.
 */
export function TwitchAdsSettings() {
  const prefs = usePreferences();
  const save = useUpdatePreferences();
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (prefs.isError) return <p className="text-sm text-destructive">{errorText(prefs.error)}</p>;
  const current = prefs.data?.twitchAds;
  const text = draft ?? current?.proxies.join("\n") ?? "";
  const send = (next: Settings, done?: () => void) => {
    save.mutate(
      { twitchAds: next },
      {
        ...(done === undefined ? {} : { onSuccess: done }),
        onError: (error) => {
          notify.error(`Could not save: ${errorText(error)}`);
        },
      },
    );
  };
  const saveList = () => {
    if (current === undefined) return;
    const lines = linesOf(text);
    const wrong = problemWith(current.skip, lines);
    setProblem(wrong);
    if (wrong !== null) return;
    send({ skip: current.skip, proxies: lines }, () => {
      setDraft(null);
      notify.success("Saved your proxy servers.");
    });
  };
  const reset = () => {
    setDraft(null);
    setProblem(null);
    send({ skip: DEFAULT_TWITCH_ADS.skip, proxies: [...DEFAULT_TWITCH_ADS.proxies] }, () => {
      notify.success("Reset Twitch ads.");
    });
  };
  const atDefaults =
    current !== undefined &&
    current.skip === DEFAULT_TWITCH_ADS.skip &&
    sameList(current.proxies, DEFAULT_TWITCH_ADS.proxies) &&
    draft === null;
  return (
    <div className="grid gap-2">
      <SettingsRow
        label="Skip Twitch ads"
        description="Twitch live streams play through a relay that swaps to a clean session when an ad starts. Their playlists go through the proxy servers below, in countries Twitch shows no ads in; the video never does."
      >
        <Switch
          aria-label="Skip Twitch ads"
          checked={current?.skip ?? false}
          disabled={current === undefined}
          onCheckedChange={(on) => {
            if (current === undefined) return;
            // Skipping needs a proxy: an empty list takes TTV LOL PRO's again.
            const proxies =
              current.proxies.length === 0 ? DEFAULT_TWITCH_ADS.proxies : current.proxies;
            send({ skip: on, proxies: [...proxies] });
          }}
        />
      </SettingsRow>
      <SettingsRow
        label="Proxy servers"
        wide
        description="Tried in order, the next when one fails. A proxy server sees only which Twitch servers your streams talk to. The defaults are TTV LOL PRO's, run by a volunteer, which keep IP addresses for up to a day."
      >
        <TextareaField
          label="Proxy servers"
          mono
          rows={4}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          help="One host:port a line."
          error={problem ?? undefined}
          value={text}
          disabled={current === undefined}
          onChange={(e) => {
            setDraft(e.target.value);
            setProblem(null);
          }}
        />
        <Button
          type="button"
          className="w-fit"
          disabled={current === undefined || save.isPending}
          onClick={saveList}
        >
          Save
        </Button>
      </SettingsRow>
      <p className="text-xs text-muted-foreground">
        A change applies to the streams you start or join after it. A stream someone else started
        without ads plays through their proxy servers. An ad can still get through now and then.
      </p>
      <ResetDefaults
        title="Reset Twitch ads?"
        description="Skipping turns on, and the proxy servers go back to TTV LOL PRO's two."
        disabled={current === undefined || atDefaults}
        onReset={reset}
      />
    </div>
  );
}
