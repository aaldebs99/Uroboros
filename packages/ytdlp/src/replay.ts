import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A stream's probe answer, kept for its pull (docs/streams.md "How fast it starts"): yt-dlp loads
 * it with `--load-info-json` instead of extracting the link a second time, and again for each
 * jump, while its formats' signed URLs last.
 */
export interface StreamReplay {
  /** yt-dlp's answer, cut down to the formats it picked and those a quality switch may pick. */
  info: Record<string, unknown>;
  /** When to stop trusting it, in ms since the epoch. */
  until: number;
}

/** What downloading never needs, and makes an answer a hundred times the size. */
const HEAVY = [
  "formats",
  "requested_formats",
  "requested_downloads",
  "requested_subtitles",
  "thumbnails",
  "heatmap",
  "subtitles",
  "automatic_captions",
];

/** How long before its URLs' own expiry an answer stops being trusted. */
const MARGIN_S = 300;
/** How long an answer is trusted when its URLs don't say. */
const UNSAID_S = 1800;
/** How long an answer is trusted at most. */
const LONGEST_S = 21_600;

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A dict without cookies: yt-dlp adds the run's own from its `--cookies` file when it downloads. */
function withoutCookies(o: Json): Json {
  const { cookies: _cookies, http_headers: headers, ...rest } = o;
  if (!isObject(headers)) return rest;
  const kept = Object.fromEntries(
    Object.entries(headers).filter(([k]) => k.toLowerCase() !== "cookie"),
  );
  return { ...rest, http_headers: kept };
}

/** The request headers that say nothing of who asks. */
const PLAIN_HEADERS = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "origin",
  "referer",
  "sec-fetch-mode",
  "user-agent",
]);

/**
 * yt-dlp's details without what a signed-in run puts in them, at any depth: the cookies beside each
 * format's, thumbnail's or subtitle's address that takes them, and every header but the plain ones,
 * as some sites' tokens, got with the cookies, are headers too.
 */
export function strippedOfCookies(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strippedOfCookies);
  if (!isObject(value)) return value;
  const { http_headers: headers, ...rest } = withoutCookies(value);
  const plain = isObject(headers)
    ? Object.entries(headers).filter(([k]) => PLAIN_HEADERS.has(k.toLowerCase()))
    : [];
  return {
    ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, strippedOfCookies(v)])),
    ...(isObject(headers) ? { http_headers: Object.fromEntries(plain) } : {}),
  };
}

/** The formats yt-dlp picked: the merged ones, or the one its `format_id` names. */
function picked(raw: Json): Json[] {
  const merged = raw.requested_formats;
  if (Array.isArray(merged) && merged.length > 0) return merged.filter(isObject);
  const formats = Array.isArray(raw.formats) ? raw.formats.filter(isObject) : [];
  return formats.filter((f) => f.format_id === raw.format_id);
}

/** The video codecs a stream copies, as yt-dlp names them (`avc1.64002A`, `av01.…`, `vp9`). */
const COPIED = /^(avc[13]|h264|av01|vp0?9)/;

/**
 * A format a quality switch may pick (docs/streams.md "Switching quality"): SDR video of a known
 * height in a codec a stream copies, without DRM, or audio alone.
 */
function switchable(f: Json): boolean {
  const { vcodec, acodec } = f;
  if (vcodec === "none") return typeof acodec === "string" && acodec !== "none";
  return (
    typeof vcodec === "string" &&
    COPIED.test(vcodec) &&
    typeof f.height === "number" &&
    (f.dynamic_range === undefined || f.dynamic_range === null || f.dynamic_range === "SDR") &&
    f.has_drm !== true
  );
}

/** The picked formats, then every other one a quality switch may pick. */
function kept(raw: Json): Json[] {
  const chosen = picked(raw);
  const ids = new Set(chosen.map((f) => f.format_id));
  const formats = Array.isArray(raw.formats) ? raw.formats.filter(isObject) : [];
  return [...chosen, ...formats.filter((f) => !ids.has(f.format_id) && switchable(f))];
}

/** When a signed URL stops working, from its `expire` (seconds since the epoch); null if unsaid. */
export function urlExpiry(url: string): number | null {
  let value: string | null;
  try {
    value = new URL(url).searchParams.get("expire");
  } catch {
    return null;
  }
  const at = value === null ? Number.NaN : Number(value);
  return Number.isFinite(at) ? at : null;
}

/** The soonest `expire` a format's URL carries, in seconds; null when none says. */
function expiry(formats: Json[]): number | null {
  let soonest: number | null = null;
  for (const f of formats) {
    const at = typeof f.url === "string" ? urlExpiry(f.url) : null;
    if (at !== null) soonest = soonest === null ? at : Math.min(soonest, at);
  }
  return soonest;
}

/**
 * yt-dlp's answer for a stream link, kept for its pull: the formats it picked and those a quality
 * switch may pick, without the lists downloading doesn't need or any cookie, and how long to trust
 * it (the URLs' own expiry less five minutes, else half an hour from extraction, at most six
 * hours). Null without a picked format (a scheduled stream) or an extraction time.
 */
export function streamReplay(raw: unknown): StreamReplay | null {
  if (!isObject(raw) || typeof raw.epoch !== "number") return null;
  if (picked(raw).length === 0) return null;
  const formats = kept(raw);
  const rest = withoutCookies(
    Object.fromEntries(Object.entries(raw).filter(([k]) => !HEAVY.includes(k))),
  );
  const expires = expiry(formats);
  const until = Math.min(
    expires === null ? raw.epoch + UNSAID_S : expires - MARGIN_S,
    raw.epoch + LONGEST_S,
  );
  return { info: { ...rest, formats: formats.map(withoutCookies) }, until: until * 1000 };
}

/**
 * Runs `fn` with the answer in a private file (this user's only), for `--load-info-json`, and
 * removes it afterwards: its URLs are signed.
 */
export async function withInfoFile<T>(
  info: Record<string, unknown>,
  fn: (path: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "uroboros-info-"));
  try {
    const path = join(dir, "info.json");
    await writeFile(path, JSON.stringify(info), { mode: 0o600 });
    return await fn(path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
