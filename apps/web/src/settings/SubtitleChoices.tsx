import { DEFAULT_PROFILE_SUBTITLES, type ProfileSubtitles } from "@uroboros/contract";
import { X } from "lucide-react";
import { useId } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import { ComboboxField } from "@/components/ui/combobox-field";
import { Switch } from "@/components/ui/switch";

import { SUBTITLE_LANGUAGES, languageName } from "./subtitleLanguages";

/** A profile's subtitles as the form holds them. */
export interface SubtitleValues {
  subtitles: boolean;
  subtitleLangs: string[];
  autoCaptions: boolean;
}

/** The most languages a profile takes (the server's limit). */
const MOST_LANGUAGES = 16;

/** A profile's subtitles as the form starts with them; a new profile's (none given), the default. */
export function subtitleValues(p?: { subtitles: ProfileSubtitles }): SubtitleValues {
  const s = p?.subtitles ?? DEFAULT_PROFILE_SUBTITLES;
  return { subtitles: s.enabled, subtitleLangs: [...s.languages], autoCaptions: s.automatic };
}

/** The subtitles the form saves. Turned off with every language taken away, the default's stay. */
export function subtitlesBody(v: SubtitleValues): ProfileSubtitles {
  return {
    enabled: v.subtitles,
    languages:
      v.subtitleLangs.length > 0 ? v.subtitleLangs : [...DEFAULT_PROFILE_SUBTITLES.languages],
    automatic: v.autoCaptions,
  };
}

/** Why the subtitles can't be saved: they are on, with no language to fetch. */
export const missingLanguage = (v: SubtitleValues): boolean =>
  v.subtitles && v.subtitleLangs.length === 0;

/** The picked languages as removable chips, in the order they were added. */
function LanguageChips({
  langs,
  labelledBy,
  onRemove,
}: {
  langs: readonly string[];
  labelledBy: string;
  onRemove: (code: string) => void;
}) {
  if (langs.length === 0) return null;
  return (
    <ul aria-labelledby={labelledBy} className="flex flex-wrap gap-2">
      {langs.map((code) => {
        const name = languageName(code);
        return (
          <li
            key={code}
            className="inline-flex h-8 items-center gap-1 rounded-full bg-raised pr-1 pl-3 text-[0.8125rem] font-medium"
          >
            {name}
            <button
              type="button"
              aria-label={`Remove ${name}`}
              onClick={() => {
                onRemove(code);
              }}
              // 1.5rem drawn, 2.75rem to touch: the hit area reaches past it, within the gaps around.
              className="relative grid size-6 place-items-center rounded-full after:absolute after:-inset-2.5 hover:bg-accent focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A profile's subtitles (docs/library.md "Subtitles and chapters"): on or off, the languages
 * picked by name (each taking its regional variants), and whether a language without the video's
 * own subtitles takes the captions of what is spoken. The languages stay while subtitles are off.
 */
export function SubtitleChoices({
  v,
  set,
}: {
  v: SubtitleValues;
  set: (patch: Partial<SubtitleValues>) => void;
}) {
  const switchId = useId();
  const headingId = useId();
  const picked = new Set(v.subtitleLangs);
  const offered = SUBTITLE_LANGUAGES.filter((l) => !picked.has(l.code));
  const add = (name: string) => {
    const language = offered.find((l) => l.name === name);
    if (language !== undefined) set({ subtitleLangs: [...v.subtitleLangs, language.code] });
  };
  return (
    <div className="grid gap-3.5">
      <span className="flex min-h-11 items-center gap-3 md:min-h-8">
        <Switch
          id={switchId}
          aria-label="Download subtitles"
          checked={v.subtitles}
          onCheckedChange={(on) => {
            set({ subtitles: on });
          }}
        />
        <label htmlFor={switchId} aria-hidden>
          Download subtitles
        </label>
      </span>
      {v.subtitles ? (
        <>
          <div className="grid gap-2">
            <p id={headingId} className="text-sm font-medium">
              Subtitle languages
            </p>
            <LanguageChips
              langs={v.subtitleLangs}
              labelledBy={headingId}
              onRemove={(code) => {
                set({ subtitleLangs: v.subtitleLangs.filter((c) => c !== code) });
              }}
            />
          </div>
          {v.subtitleLangs.length < MOST_LANGUAGES ? (
            <ComboboxField
              label="Add a language"
              options={offered.map((l) => l.name)}
              value=""
              onChange={add}
              clearOnPick
              placeholder="Type to search"
              help="A language takes its regional variants too: English takes British English."
              error={missingLanguage(v) ? "Pick a language, or turn subtitles off" : null}
            />
          ) : (
            <p className="text-xs text-muted-foreground">Up to 16 languages.</p>
          )}
          <label className="flex min-h-8 items-center gap-3">
            <Checkbox
              checked={v.autoCaptions}
              onChange={(e) => {
                set({ autoCaptions: e.target.checked });
              }}
            />
            Auto-generated captions when a language has no subtitles
          </label>
        </>
      ) : null}
    </div>
  );
}
