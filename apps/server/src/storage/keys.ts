/**
 * Where each stored file goes (docs/downloads.md "Storage"): a key made from the file's ids alone,
 * the same on S3 and a filesystem, so a library copies from one to the other unchanged and a
 * video's title, channel or a person's own details never move a file.
 */

const MAX_SEGMENT_BYTES = 100;

function isUnsafe(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return ch === "/" || ch === "\\" || code < 0x20 || code === 0x7f;
}

/** Cuts `value` to at most `max` UTF-8 bytes without splitting a code point. */
function cutToBytes(value: string, max: number): string {
  let out = "";
  let used = 0;
  for (const ch of value) {
    const size = Buffer.byteLength(ch, "utf8");
    if (used + size > max) break;
    out += ch;
    used += size;
  }
  return out;
}

/**
 * One safe path segment from untrusted metadata: separators and control characters become `_`,
 * leading dots go (so never `.`, `..` or a hidden file), it is trimmed and cut to 100 bytes on a
 * character boundary, and an empty result is `_`.
 */
export function sanitizeSegment(value: string | null): string {
  const replaced = Array.from(value ?? "", (ch) => (isUnsafe(ch) ? "_" : ch)).join("");
  const trimmed = cutToBytes(replaced.trim().replace(/^\.+/, ""), MAX_SEGMENT_BYTES).trim();
  return trimmed === "" ? "_" : trimmed;
}

/** Where a rendition's file goes: its profile and revision keep two of one video apart. */
export function renditionKey(
  mediaId: string,
  profileId: string,
  revision: string,
  ext: string,
): string {
  return `media/${mediaId}/${profileId}-${revision}.${ext}`;
}

/** Where a media's thumbnail or `.info.json` goes. */
export function sidecarKey(mediaId: string, kind: "thumbnail" | "info", ext: string): string {
  return `media/${mediaId}/${kind}.${ext}`;
}

/** Where a media's subtitle file for `lang` goes; a language with a separator can't leave it. */
export function subtitleKey(mediaId: string, lang: string): string {
  return `media/${mediaId}/subs/${sanitizeSegment(lang.replace(/[/\\]/g, "_"))}.vtt`;
}
