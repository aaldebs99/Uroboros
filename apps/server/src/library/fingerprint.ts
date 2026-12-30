import { z } from "zod";

/**
 * A copy's source fingerprint (docs/library.md "Versions"): the formats yt-dlp chose for it, each
 * with what tells its file apart. Sites publish no checksum, and a stored file is never the bytes a
 * site serves (video and audio are merged), so a refetch compares these instead: when every format
 * is the same file, fetching again would bring the same video.
 */
export const SourceFormat = z.object({
  formatId: z.string(),
  /** Exact bytes, when the site says (not yt-dlp's estimate). */
  size: z.number().nullable(),
  /** YouTube's last-modified time of the file, from its link (`lmt`). */
  lmt: z.string().nullable(),
  /** A single-file format's ETag and Last-Modified, as the site's server answers for it. */
  etag: z.string().nullable(),
  lastModified: z.string().nullable(),
});
export type SourceFormat = z.infer<typeof SourceFormat>;

const Stored = z.array(SourceFormat);

/** A stored fingerprint (`renditions.source_formats`); null when there is none or it doesn't parse. */
export function storedFingerprint(json: unknown): SourceFormat[] | null {
  const parsed = Stored.safeParse(json);
  return parsed.success && parsed.data.length > 0 ? parsed.data : null;
}

/** What comparing two fingerprints tells: the same files, others, or nothing either way. */
export type SourceVerdict = "same" | "different" | "unknown";

/**
 * Two formats compared: another format, or anything both know differing, is another file; at least
 * one thing both know alike, and nothing differing, the same; nothing both know, unknown.
 */
function compareFormat(a: SourceFormat, b: SourceFormat): SourceVerdict {
  if (a.formatId !== b.formatId) return "different";
  const known: [unknown, unknown][] = [
    [a.size, b.size],
    [a.lmt, b.lmt],
    [a.etag, b.etag],
    [a.lastModified, b.lastModified],
  ];
  let alike = false;
  for (const [x, y] of known) {
    if (x === null || y === null) continue;
    if (x !== y) return "different";
    alike = true;
  }
  return alike ? "same" : "unknown";
}

/**
 * What the site would hand over now (`now`) against what a copy was fetched from (`stored`): other
 * formats or any file known to differ is `different`; every file known alike, `same`; otherwise (no
 * fingerprint, or nothing known of a file) `unknown`.
 */
export function compareSource(
  stored: readonly SourceFormat[] | null,
  now: readonly SourceFormat[] | null,
): SourceVerdict {
  if (stored === null || now === null) return "unknown";
  if (stored.length !== now.length) return "different";
  const verdicts = stored.map((f, i) => {
    const other = now[i];
    return other === undefined ? "different" : compareFormat(f, other);
  });
  if (verdicts.includes("different")) return "different";
  return verdicts.every((v) => v === "same") ? "same" : "unknown";
}

/** Whether the site would hand over the same files as `stored` was fetched from. */
export const sameSource = (
  stored: readonly SourceFormat[] | null,
  now: readonly SourceFormat[] | null,
): boolean => compareSource(stored, now) === "same";
