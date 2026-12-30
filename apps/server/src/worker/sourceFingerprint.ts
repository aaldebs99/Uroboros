import type { Format, VideoInfo } from "@uroboros/ytdlp";
import type { SourceFormat } from "../library/fingerprint.ts";

/**
 * A source's fingerprint as yt-dlp answers for it (docs/library.md "Versions"): the formats it chose,
 * each with its exact size and, on YouTube, the last-modified time in its link; elsewhere, a
 * single-file format's ETag and Last-Modified, asked of the site's server for its first byte (a
 * ranged GET: some servers refuse HEAD). Run by a job consumer only, as yt-dlp is: the link is the
 * one yt-dlp would download, asked with the headers yt-dlp gives for it. A streamed format (HLS,
 * DASH) has no file to ask about.
 */

/** `fetch`, or a stand-in for it in tests (no test reaches a site). */
export type FetchSource = (url: string, init: RequestInit) => Promise<Response>;

const SINGLE_FILE = new Set(["http", "https"]);
const ASK_MS = 10_000;

interface ServerMarks {
  size: number | null;
  etag: string | null;
  lastModified: string | null;
}

const NONE: ServerMarks = { size: null, etag: null, lastModified: null };

/** What the site's server says of a single-file format's file; nothing when it won't say. */
async function serverMarks(ask: FetchSource, f: Format): Promise<ServerMarks> {
  if (f.url === null || !SINGLE_FILE.has(f.protocol ?? "")) return NONE;
  try {
    const res = await ask(f.url, {
      method: "GET",
      headers: { ...f.httpHeaders, Range: "bytes=0-0" },
      redirect: "follow",
      signal: AbortSignal.timeout(ASK_MS),
    });
    await res.body?.cancel();
    if (!res.ok) return NONE;
    const total = /\/(\d+)$/.exec(res.headers.get("content-range") ?? "")?.[1];
    const length = res.status === 200 ? res.headers.get("content-length") : null;
    const size = total ?? length;
    return {
      size: size === null ? null : Number(size),
      etag: res.headers.get("etag"),
      lastModified: res.headers.get("last-modified"),
    };
  } catch {
    return NONE;
  }
}

/**
 * The fingerprint of what `info` (yt-dlp's answer, its formats chosen) would fetch from `extractor`'s
 * site; null when the chosen formats aren't all listed.
 */
export async function fingerprintOf(
  deps: { fetchSource?: FetchSource | undefined },
  info: VideoInfo,
  extractor: string,
): Promise<SourceFormat[] | null> {
  if (info.formatId === null) return null;
  const chosen = info.formatId.split("+").map((id) => info.formats.find((f) => f.formatId === id));
  if (chosen.length === 0 || chosen.some((f) => f === undefined)) return null;
  const ask = deps.fetchSource ?? fetch;
  // YouTube's links say when their files changed; asking its servers adds nothing but requests.
  const youtube = extractor === "youtube";
  return Promise.all(
    (chosen as Format[]).map(async (f) => {
      const marks = youtube ? NONE : await serverMarks(ask, f);
      return {
        formatId: f.formatId,
        size: (f.filesizeIsApprox ? null : f.filesize) ?? marks.size,
        lmt: youtube ? f.lastModified : null,
        etag: marks.etag,
        lastModified: marks.lastModified,
      };
    }),
  );
}
