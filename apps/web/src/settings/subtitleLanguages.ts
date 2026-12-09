/**
 * The languages a profile's subtitles are picked from (Settings › Profiles; docs/library.md
 * "Subtitles and chapters"): those YouTube captions in, as base codes, since a code takes its
 * regional variants too (`pt` takes `pt-PT` and `pt-BR`). YouTube's own codes stand where they
 * differ (`iw` for Hebrew), with Chinese both whole and in either script.
 */
const CODES = [
  "aa ab af ak am ar as ay az ba be bg bho bn bo br bs ca ceb co crs cs cy da de dv dz ee ",
  "el en eo es et eu fa fi fil fj fo fr fy ga gaa gd gl gn gu gv ha haw hi hmn hr ht hu hy ",
  "id ig is it iu iw ja jv ka kha kk kl km kn ko kri ku ky la lb lg ln lo lt lua luo lv ",
  "mfe mg mi mk ml mn mr ms mt my ne new nl no nso ny oc om or os pa pam pl ps pt qu rn ro ",
  "ru rw sa sd sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tn to tr ts tt ",
  "tum ug uk ur uz ve vi war wo xh yi yo zh zh-Hans zh-Hant zu",
]
  .join("")
  .split(" ");

const names = new Intl.DisplayNames(["en"], { type: "language", fallback: "code" });

/** A language code's English name ("pt-BR" is "Brazilian Portuguese"), or the code itself. */
export function languageName(code: string): string {
  try {
    return names.of(code) ?? code;
  } catch {
    // Not a language tag at all.
    return code;
  }
}

/** Every language, by name. */
export const SUBTITLE_LANGUAGES: readonly { code: string; name: string }[] = CODES.map((code) => ({
  code,
  name: languageName(code),
})).sort((a, b) => a.name.localeCompare(b.name, "en"));
