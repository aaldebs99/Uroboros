import type { SubtitleTrack, VideoInfo } from "./info.ts";
import { urlExpiry } from "./replay.ts";

/**
 * Which of a video's subtitles a fetch asks for (docs/library.md "Subtitles and chapters"). yt-dlp
 * lists YouTube's captions by language, and for a video dubbed into other languages the list for
 * the spoken language mixes its own captions with machine translations of each dub's (`tlang`),
 * a translation last, which is the one yt-dlp takes: YouTube rate-limits those hard. Its
 * `<lang>-orig` key is always the captions of what is spoken, so that is the one asked for, and
 * nothing is ever asked for that is a translation.
 */

/** What a profile wants: language codes (`en` takes `en-GB` too), and automatic captions or not. */
export interface SubtitleChoice {
  readonly languages: readonly string[];
  readonly automatic: boolean;
}

/** One track to ask yt-dlp for: its key in yt-dlp's lists, and what it is stored as. */
export interface SubtitlePick {
  /** yt-dlp's key (`--sub-langs`), the file's `<id>.<key>.vtt`. */
  key: string;
  /** The language it is stored under: `en` for YouTube's `en-orig`. */
  lang: string;
  automatic: boolean;
}

/** Keys yt-dlp's `--sub-langs` (a regular expression each) matches only as they are. */
const PLAIN_KEY = /^[\w-]+$/;
const ORIG = "-orig";
/** How long before its link's own expiry a track counts as gone. */
const MARGIN_S = 300;

/** Whether `lang` is `code` or one of its variants (`en` covers `en-GB`). */
const covers = (code: string, lang: string): boolean =>
  lang === code || lang.startsWith(`${code}-`);

/** Whether a site's list for a language holds a machine translation (YouTube's `tlang`). */
function translated(tracks: readonly SubtitleTrack[]): boolean {
  return tracks.some((t) => {
    if (t.url === null) return false;
    try {
      return new URL(t.url).searchParams.has("tlang");
    } catch {
      return false;
    }
  });
}

/** The automatic track for `code`: what is spoken in it (`-orig`), or a list with no translation. */
function automaticFor(
  captions: Readonly<Record<string, SubtitleTrack[]>>,
  code: string,
  ownKeys: ReadonlySet<string>,
): SubtitlePick | null {
  const spoken = `${code}${ORIG}`;
  if (PLAIN_KEY.test(spoken) && captions[spoken] !== undefined) {
    return { key: spoken, lang: code, automatic: true };
  }
  const plain = captions[code];
  if (plain === undefined || ownKeys.has(code) || !PLAIN_KEY.test(code) || translated(plain)) {
    return null;
  }
  return { key: code, lang: code, automatic: true };
}

/**
 * The tracks to ask for, by the choice's languages in order: for each, every one of the video's
 * own subtitles in it or a variant of it, else (with automatic captions on) the captions of what
 * is spoken in it; none for a language the video already has (`have`, its stored languages) or
 * offers only as a translation. Each stored language appears once.
 */
export function pickSubtitles(
  info: Pick<VideoInfo, "subtitles" | "automaticCaptions">,
  choice: SubtitleChoice,
  have: readonly string[] = [],
): SubtitlePick[] {
  const ownKeys = new Set(
    Object.keys(info.subtitles).filter((k) => PLAIN_KEY.test(k) && !k.endsWith(ORIG)),
  );
  const picks: SubtitlePick[] = [];
  const taken = new Set<string>();
  for (const code of new Set(choice.languages)) {
    if (have.some((lang) => covers(code, lang))) continue;
    const own = [...ownKeys].filter((k) => covers(code, k) && !taken.has(k));
    if (own.length > 0) {
      for (const key of own) {
        picks.push({ key, lang: key, automatic: false });
        taken.add(key);
      }
      continue;
    }
    if (!choice.automatic) continue;
    const pick = automaticFor(info.automaticCaptions, code, ownKeys);
    if (pick !== null && !taken.has(pick.lang)) {
      picks.push(pick);
      taken.add(pick.lang);
    }
  }
  return picks;
}

/**
 * Whether any picked track's link has expired, or will within five minutes (YouTube's last about
 * seven hours): a fetch that took longer than that asks for the video's details again first.
 */
export function picksExpired(
  info: Pick<VideoInfo, "subtitles" | "automaticCaptions">,
  picks: readonly SubtitlePick[],
  nowMs: number,
): boolean {
  return picks.some((p) => {
    const tracks = (p.automatic ? info.automaticCaptions : info.subtitles)[p.key] ?? [];
    return tracks.some((t) => {
      const at = t.url === null ? null : urlExpiry(t.url);
      return at !== null && at - MARGIN_S <= nowMs / 1000;
    });
  });
}
